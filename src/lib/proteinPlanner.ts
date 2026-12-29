import type { Catalog, MainService, MenuItem, Parity, Weekday } from "./types";
import { RULES, cycleOrder, sharedCycleDistance } from "./rules";
import { makeRng } from "./engine/context";

type EligibleSlot={weekday:number;service:string;component:string;ids:string[]};
export type ProteinSlot={weekday:Weekday;service:MainService;proteinId:string};

/**
 * Distribuye primero las 21 cuotas exactas de proteína. Esta fase no elige recetas:
 * solo garantiza la estructura semanal antes de pedir una preparación concreta.
 */
export function buildExactProteinPlan(args:{
  catalog:Catalog;parity:Parity;arrival:Weekday;eligibleBySlot:EligibleSlot[];locked?:MenuItem[];
  /** Otras recepciones que comparten este menú maestro (p. ej. martes y miércoles). */
  arrivals?:Weekday[];
  /** Proteínas servidas el último día (Día 7) de la semana anterior: no pueden ir el Día 1. */
  previousLastDayProteins?:string[];
  /** Variante del reparto: con semilla se desempatan opciones al azar (reproducible). */
  seed?:string;
}):ProteinSlot[]{
 const rng=args.seed?makeRng(args.seed):null;
 const {catalog,parity,arrival,eligibleBySlot}=args;
 const arrivals=args.arrivals??[];
 const blockedFirstDay=new Set((args.previousLastDayProteins??[]).filter(p=>p!=="huevo"&&p!=="pollo"));
 const recipeById=new Map(catalog.recipes.map(r=>[r.id,r]));
 const proteinById=new Map(catalog.proteins.map(p=>[p.id,p]));
 const targets=new Map(catalog.proteins
   .filter(p=>p.active&&!p.soup_only&&p.target_frequency>0&&(p.parity==="todas"||p.parity===parity))
   .map(p=>[p.id,p.target_frequency]));
 const total=[...targets.values()].reduce((a,b)=>a+b,0);
 if(total!==21) throw new Error(`Las frecuencias exactas de proteínas suman ${total}; deben sumar exactamente 21 platos fuertes.`);

 const lockedMap=new Map((args.locked??[])
   .filter(x=>x.locked&&x.component==="main"&&x.protein_id)
   .map(x=>[`${x.weekday}|${x.service}`,x.protein_id!]));
 const slots=eligibleBySlot.filter(x=>x.component==="main").map(x=>{
   const proteins=[...new Set(x.ids.map(id=>recipeById.get(id)?.primary_protein_id)
     .filter((id):id is string=>!!id&&targets.has(id)))];
   const locked=lockedMap.get(`${x.weekday}|${x.service}`);
   return {weekday:x.weekday as Weekday,service:x.service as MainService,proteins:locked?[locked]:proteins};
 });
 if(slots.length!==21) throw new Error(`Se esperaban 21 espacios de platos fuertes y se encontraron ${slots.length}.`);
 for(const s of slots) if(!s.proteins.length) throw new Error(`No hay proteína elegible para weekday=${s.weekday}, service=${s.service}.`);

 const SERVICES:MainService[]=["breakfast","lunch","dinner"];
 const DAYS=[0,1,2,3,4,5,6] as Weekday[];
 const cycle=cycleOrder(arrival);
 const firstCycleDay=cycle[0];
 const lastCycleDay=cycle[6];
 const allowed=new Map(slots.map(s=>[`${s.weekday}|${s.service}`,new Set(s.proteins)]));
 const near=(a:Weekday,b:Weekday)=>a!==b&&sharedCycleDistance(a,b,arrival,arrivals)<=RULES.MIN_PROTEIN_GAP_DAYS;
 const isPork=(pid:string)=>pid!=="chorizo"&&proteinById.get(pid)?.origin==="cerdo";

 /**
  * Reparto de las proteínas de un día entre desayuno, almuerzo y cena. Devuelve null si no caben:
  * cada servicio debe admitir su proteína y, si coinciden dos de cerdo, solo pueden ir en desayuno y cena.
  */
 const assignServices=(day:Weekday,list:string[],pick=false):Map<MainService,string>|null=>{
   const origins=new Map<string,number>();
   for(const pid of list){if(pid==="chorizo")continue;const o=proteinById.get(pid)!.origin;origins.set(o,(origins.get(o)??0)+1);}
   for(const [origin,n] of origins)if(n>1&&(origin!=="cerdo"||n>2))return null;
   const porkPair=(origins.get("cerdo")??0)===2;
   const found:Map<MainService,string>[]=[];
   const walk=(i:number,used:Map<MainService,string>)=>{
     if(found.length&&!pick)return;
     if(i===list.length){
       if(porkPair){const where=[...used.entries()].filter(([,pid])=>isPork(pid)).map(([service])=>service);if(!(where.includes("breakfast")&&where.includes("dinner")))return;}
       found.push(new Map(used));return;
     }
     for(const service of SERVICES){
       if(used.has(service)||!allowed.get(`${day}|${service}`)?.has(list[i]))continue;
       used.set(service,list[i]);walk(i+1,used);used.delete(service);
     }
   };
   walk(0,new Map());
   if(!found.length)return null;
   return pick&&rng?found[Math.floor(rng()*found.length)]:found[0];
 };

 const dayList=new Map<Weekday,string[]>(DAYS.map(d=>[d,[]]));
 const porkDoubles=()=>DAYS.filter(d=>dayList.get(d)!.filter(isPork).length===2).length;
 const fits=(pid:string,day:Weekday)=>{
   const list=dayList.get(day)!;
   if(list.length>=3||list.includes(pid))return false;
   if(day===firstCycleDay&&blockedFirstDay.has(pid))return false;   // cruce de semana: la proteína del Día 7 anterior no se repite el Día 1
   if(day===lastCycleDay&&pid==="pollo")return false;                // el Día 1 siguiente siempre lleva pollo
   return assignServices(day,[...list,pid])!==null;
 };

 // Bloqueados: su proteína ya ocupa ese día.
 const remaining=new Map(targets);
 for(const [key,pid] of lockedMap){
   if(!targets.has(pid))continue;
   const day=Number(key.split("|")[0]) as Weekday;
   if(!dayList.get(day)!.includes(pid)){dayList.get(day)!.push(pid);remaining.set(pid,(remaining.get(pid)??0)-1);}
 }
 for(const d of DAYS)if(!assignServices(d,dayList.get(d)!))throw new Error(`Los platos bloqueados del día ${d} no caben en sus servicios.`);

 /** Conjuntos de días posibles para una proteína: sin días contiguos en ninguna recepción (salvo huevo). */
 const daySets=(pid:string,n:number):Weekday[][]=>{
   const placed=DAYS.filter(d=>dayList.get(d)!.includes(pid));
   const candidates=DAYS.filter(d=>!placed.includes(d)&&SERVICES.some(s=>allowed.get(`${d}|${s}`)?.has(pid)));
   const out:Weekday[][]=[];
   const build=(start:number,chosen:Weekday[])=>{
     if(chosen.length===n){out.push([...chosen]);return;}
     for(let i=start;i<candidates.length;i++){
       const d=candidates[i];
       if(pid!=="huevo"&&[...placed,...chosen].some(o=>near(o,d)))continue;
       chosen.push(d);build(i+1,chosen);chosen.pop();
     }
   };
   build(0,[]);
   if(pid==="pollo"&&!placed.includes(firstCycleDay))return out.filter(set=>set.includes(firstCycleDay));
   return out;
 };

 const pending=[...remaining.entries()].filter(([,n])=>n>0).map(([pid,n])=>({pid,n,sets:daySets(pid,n)}));
 for(const x of pending)if(!x.sets.length)throw new Error(`No hay días válidos para ${proteinById.get(x.pid)?.name??x.pid} con las cuotas y reglas actuales.`);
 // Primero las proteínas con menos alternativas (domingo fijo, fritada, pollo del Día 1…).
 pending.sort((a,b)=>a.sets.length-b.sets.length||b.n-a.n||a.pid.localeCompare(b.pid));
 if(rng)for(const x of pending)x.sets=x.sets.map(set=>({set,k:rng()})).sort((a,b)=>a.k-b.k).map(x=>x.set);

 const solve=(i:number):boolean=>{
   if(i===pending.length)return DAYS.every(d=>dayList.get(d)!.length===3)&&dayList.get(firstCycleDay)!.includes("pollo");
   const {pid}=pending[i];
   for(const set of pending[i].sets){
     if(!set.every(d=>fits(pid,d)))continue;
     for(const d of set)dayList.get(d)!.push(pid);
     if(porkDoubles()<=RULES.PORK_EXCEPTIONS_ALLOWED&&roomLeft(i+1)&&solve(i+1))return true;
     for(const d of set){const list=dayList.get(d)!;list.splice(list.indexOf(pid),1);}
   }
   return false;
 };
 /** Poda: a cada proteína pendiente le deben quedar suficientes días donde todavía cabe. */
 const roomLeft=(from:number)=>{
   for(let j=from;j<pending.length;j++){
     const {pid,n}=pending[j];
     if(DAYS.filter(d=>fits(pid,d)).length<n)return false;
   }
   return true;
 };
 if(!solve(0))throw new Error("No existe una distribución válida de las 21 proteínas con las cuotas y reglas actuales, incluyendo Pollo en el primer día posterior a recepción, separación entre días contiguos y la repetición diaria de cerdo únicamente en desayuno + cena.");

 const plan:ProteinSlot[]=[];
 for(const d of DAYS){
   const byService=assignServices(d,dayList.get(d)!,true);
   if(!byService)throw new Error(`No se pudo repartir las proteínas del día ${d} entre sus servicios.`);
   for(const [service,proteinId] of byService)plan.push({weekday:d,service,proteinId});
 }
 return plan;
}