import Header from "@/components/Header";
import GeneratorClient from "./GeneratorClient";
import { getRepo } from "@/lib/db";
import { isoWeekOf } from "@/lib/dates";

export const dynamic="force-dynamic";
export const maxDuration=120;

export default async function GenerarPage({searchParams}:{searchParams:{year?:string;week?:string;camp?:string}}){
  const repo=getRepo(); const [catalog,history]=await Promise.all([repo.getCatalog(),repo.listMenus()]);
  // Por defecto se propone la semana siguiente, también al cambiar de año.
  const nextWeekDate=new Date(); nextWeekDate.setDate(nextWeekDate.getDate()+7); const next=isoWeekOf(nextWeekDate); const year=Number(searchParams.year)||next.year; const week=Number(searchParams.week)||next.week; const campId=searchParams.camp||catalog.camps.find(c=>c.active)?.id||"";
  const lastUsed:Record<string,string>={}; for(const menu of [...history].sort((a,b)=>a.year-b.year||a.week_number-b.week_number)){for(const item of menu.items){if(item.recipe_id)lastUsed[item.recipe_id]=`Semana ${menu.week_number}`;if(item.salad_recipe_id)lastUsed[item.salad_recipe_id]=`Semana ${menu.week_number}`;}}
  return <><Header title="Planificación semanal" subtitle="Generación inteligente con reglas, stock e historial aplicados automáticamente."/><div className="page-pad"><GeneratorClient catalog={catalog} lastUsed={lastUsed} defaults={{year,week,campId}} history={history.map(m=>({id:m.id,camp_id:m.camp_id,year:m.year,week_number:m.week_number,supply_arrival_weekday:m.supply_arrival_weekday,items:m.items}))}/></div></>;
}
