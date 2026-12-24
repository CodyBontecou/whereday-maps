import * as L from "leaflet";
import { BlockConfig, ExportShape, LocationPoint } from "../types";
import { IsoMeSettings, resolveTileLayer } from "../settings";
import { addBasemap } from "./basemap";
import { cssColor } from "./theme";
import { quietStreets, resolveStyle } from "../look";
import { localDay, parseDay } from "../atlas";
import { dayPeriod, dayTitle, groupPlaces, kmLabel, placeLabel, placeTimes, plural, spanLabel, timeLabel } from "../places";
import { staySegments, StaySegment, daySamples, routeSummary, arrivalCounts, rhythmCounts, moveDay } from "../visualizations";

const weekday=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
const dayLabel=(day:string)=>parseDay(day)!.toLocaleDateString([],{month:"long",day:"numeric"});
const hourLabel=(time:number)=>new Date(time).toLocaleTimeString(undefined,{hour:"numeric"});
function btn(parent: HTMLElement,text:string,label:string,callback:()=>void): HTMLButtonElement {
	const b=parent.createEl("button",{text});b.type="button";b.setAttribute("aria-label",label);b.addEventListener("click",callback);return b;
}
function icon(parent:HTMLElement,path:string):void {
	svgEl(svgEl(parent,"svg",{viewBox:"0 0 16 16",width:"16",height:"16","aria-hidden":"true",class:"wd-icon"}),"path",{d:path});
}
function svgEl<K extends keyof SVGElementTagNameMap>(parent:SVGElement|HTMLElement,tag:K,attrs:Record<string,string>):SVGElementTagNameMap[K] {
	return parent.createSvg(tag,{attr:attrs});
}

/** A single visualization owns only its DOM/map/timers. It never reads or writes journal state. */
export function renderVisualization(parent:HTMLElement,data:ExportShape,cfg:BlockConfig,anchor:Date,settings:IsoMeSettings,onDateChange?:(day:string)=>void):()=>void {
	const view=cfg.view!;parent.addClass("wd-viz-block");parent.addClass(`wd-viz-${view}-block`);
	const field=resolveStyle(cfg,settings.mapStyle)==="field-notes",monthly=view==="return-calendar";
	if(field)parent.addClass("wd-appearance");else parent.removeClass("wd-appearance");
	const card=parent.createDiv({cls:`wd-viz wd-viz-${view}`});
	const header=card.createDiv({cls:"wd-viz-header"}),heading=header.createDiv({cls:"wd-viz-heading"}),title=heading.createEl("h3",{text:cfg.title||(view==="weekly-rhythm"?"Weekly rhythm":"")});
	// A custom title keeps the date beside it; without one the date is the title.
	const dateLabel=view==="weekly-rhythm"?null:cfg.title?heading.createSpan():title;dateLabel?.setAttribute("aria-live","polite");
	let day=localDay(anchor),disposed=false,stopBody:(()=>void)|undefined;
	const body=card.createDiv({cls:"wd-viz-body"});
	let date:HTMLInputElement|undefined;
	const draw=()=>{
		if(disposed)return;stopBody?.();stopBody=undefined;body.empty();
		if(date)date.value=day;
		if(dateLabel)dateLabel.textContent=monthly?parseDay(day)!.toLocaleDateString(undefined,{month:"long",year:"numeric"}):dayTitle(day);
		if(view==="stay-strip"||view==="day-dial")renderStays(body,data,cfg,day,field);
		else if(view==="route-card")stopBody=renderRouteCard(body,data,cfg,day,settings,field);
		else if(view==="return-calendar")renderCalendar(body,data,cfg,day);
		else renderRhythm(body,data,cfg);
	};
	const go=(next:string)=>{day=next;onDateChange?.(day);draw();};
	if(view!=="weekly-rhythm") {
		const navigation=header.createDiv({cls:"wd-viz-date"});
		icon(btn(navigation,"",monthly?"Previous month":"Previous day",()=>go(moveDay(day,-1,monthly))),"M10 3 5 8l5 5");
		const jump=navigation.createEl("label",{cls:"wd-viz-jump"});icon(jump,"M2.5 4h11v9.5h-11zM2.5 7h11M5.5 2v3M10.5 2v3");
		date=jump.createEl("input");date.type="date";date.value=day;date.setAttribute("aria-label","Visualization date");
		date.addEventListener("click",()=>{try{date?.showPicker?.();}catch{/* the field still takes typing */}});
		date.addEventListener("change",()=>{if(parseDay(date!.value))go(date!.value);});
		icon(btn(navigation,"",monthly?"Next month":"Next day",()=>go(moveDay(day,1,monthly))),"M6 3l5 5-5 5");
	}
	draw();
	return ()=>{disposed=true;stopBody?.();};
}
function renderStays(parent:HTMLElement,data:ExportShape,cfg:BlockConfig,day:string,field:boolean):void {
	const {stays,hidden,hours}=staySegments(data,day,cfg.min_stop_minutes??1);
	if(!stays.length) {
		parent.createEl("p",{text:hidden?`Only stops shorter than ${plural(cfg.min_stop_minutes??1,"minute")} on ${dayLabel(day)}.`:`No stays recorded on ${dayLabel(day)}.`,cls:"wd-viz-empty"});return;
	}
	// Numbers follow the day; the main place is where most of it went.
	const times=placeTimes(groupPlaces(stays.map(s=>s.visit),data.exportDate),dayPeriod(day),data.exportDate);
	const main=times.reduce((a,b)=>b.minutes>a.minutes?b:a),order:typeof times=[];
	const place=(s:StaySegment)=>times.find(t=>t.visits.includes(s.visit))??main;
	for(const s of stays)if(!order.includes(place(s)))order.push(place(s));
	const lanes=Math.max(...stays.map(s=>s.lane))+1;
	const chart=parent.createDiv({cls:cfg.view==="day-dial"?"wd-dial-figure":"wd-strip-figure"}),list=parent.createEl("ol",{cls:"wd-stays"});
	const rows=stays.map(s=>{
		const row=list.createEl("li",{cls:place(s)===main?"is-main":""});
		row.createEl("b",{text:field?String(order.indexOf(place(s))+1):""});
		row.createSpan({text:`${timeLabel(s.from)} – ${timeLabel(s.until)}`,cls:"wd-stay-time"});
		row.createSpan({text:`${s.visit.locationName?.trim()||(order.length>1?`Place ${order.indexOf(place(s))+1}`:"Unnamed place")}${s.visit.departedAt?"":", still there at export"}`,cls:"wd-stay-name"});
		row.createSpan({text:spanLabel(s.minutes),cls:"wd-stay-length"});
		return row;
	});
	const link=(part:HTMLElement|SVGElement,i:number)=>{
		const mark=(on:boolean)=>{for(const el of [part,rows[i]])el.classList?.toggle("is-active",on);};
		for(const el of [part,rows[i]]){el.addEventListener("pointerenter",()=>mark(true));el.addEventListener("pointerleave",()=>mark(false));}
	};
	if(cfg.view==="stay-strip") {
		// The list under it says the same in words.
		const strip=chart.createDiv({cls:"wd-strip"});strip.setAttribute("aria-hidden","true");
		stays.forEach((s,i)=>{
			const part=strip.createDiv({cls:`wd-strip-stay${place(s)===main?" is-main":""}`});part.title=placeLabel(place(s).place);
			part.style.left=`${s.start*100}%`;part.style.width=`${(s.end-s.start)*100}%`;part.style.top=`${s.lane/lanes*100}%`;part.style.height=`${100/lanes}%`;link(part,i);
		});
		const axis=chart.createDiv({cls:"wd-viz-axis"}),{start,end}=dayPeriod(day);axis.setAttribute("aria-hidden","true");
		for(const part of [0,.25,.5,.75,1])axis.createSpan({text:hourLabel(start+(end-start)*part)});
	} else {
		const ring=26,edge=163,others=times.filter(t=>t!==main&&t.minutes>0),away=others.reduce((sum,t)=>sum+t.minutes,0);
		const big=spanLabel(others.length?away:main.minutes),small=others.length?`at ${plural(others.length,"other place")}`:main.place.name?`at ${main.place.name}`:"at one place";
		const svg=svgEl(chart,"svg",{viewBox:"-10 -10 400 400",role:"img","aria-label":`24-hour dial of ${plural(stays.length,"stay")}. ${big} ${small}.`,class:"wd-dial-clock"});
		svgEl(svg,"circle",{cx:"190",cy:"190",r:"150",class:"wd-dial-ring"});
		stays.forEach((s,i)=>{
			const width=ring/lanes,radius=edge-width*(s.lane+.5),around=2*Math.PI*radius,gap=Math.min(1.5,(s.end-s.start)*around/3),length=(s.end-s.start)*around-gap;
			const arc=svgEl(svg,"circle",{cx:"190",cy:"190",r:radius.toFixed(2),class:`wd-dial-stay${place(s)===main?" is-main":""}`,"stroke-width":String(width),"stroke-dasharray":`${length.toFixed(2)} ${(around-length).toFixed(2)}`,"stroke-dashoffset":(-s.start*around-gap/2).toFixed(2),transform:"rotate(-90 190 190)"});
			svgEl(arc,"title",{}).textContent=placeLabel(place(s).place);link(arc,i);
		});
		for(let hour=0;hour<24;hour++) {
			const angle=hour*Math.PI/12,at=(radius:number,turn:(n:number)=>number)=>(190+radius*turn(angle)).toFixed(1),out=hour%6?173:178;
			svgEl(svg,"line",{x1:at(168,Math.sin),y1:at(-168,Math.cos),x2:at(out,Math.sin),y2:at(-out,Math.cos),class:"wd-dial-hour"});
		}
		const text=(value:string,y:number,cls:string)=>{svgEl(svg,"text",{x:"190",y:String(y),"text-anchor":"middle",class:cls}).textContent=value;};
		text("Midnight",2,"wd-dial-small");text("Noon",388,"wd-dial-small");text(big,196,"wd-dial-big");text(small.length>30?`${small.slice(0,29)}…`:small,222,"wd-dial-small");
	}
	const notes=[hidden?`${plural(hidden,"shorter stop")} hidden.`:"",hours===24?"":`The clocks changed: this day had ${hours} hours.`].filter(Boolean).join(" ");
	if(notes)parent.createEl("p",{text:notes,cls:"wd-viz-caption"});
}
function renderCalendar(parent:HTMLElement,data:ExportShape,cfg:BlockConfig,day:string):void {
	const picker=parent.createEl("select",{cls:"wd-viz-place-select"});picker.setAttribute("aria-label","Filter by exported place name");
	const names=[...new Set((data.visits??[]).map(v=>v.locationName?.trim()).filter((v):v is string=>!!v))].sort((a,b)=>a.localeCompare(b));
	picker.createEl("option",{text:"All stops"}).value="";
	if(cfg.place&&!names.includes(cfg.place))names.unshift(cfg.place);
	for(const name of names)picker.createEl("option",{text:name}).value=name;
	picker.value=cfg.place??"";
	const calendar=parent.createDiv({cls:"wd-viz-calendar"}),selection=parent.createEl("p",{cls:"wd-viz-selection"});selection.setAttribute("role","status");
	const draw=()=>{
		calendar.empty();const month=day.slice(0,7),counts=arrivalCounts(data,month,picker.value);
		const first=parseDay(`${month}-01`)!,last=new Date(first.getFullYear(),first.getMonth()+1,0).getDate(),offset=(first.getDay()+6)%7;
		const max=Math.max(1,...counts.values());
		for(const name of ["M","T","W","T","F","S","S"])calendar.createSpan({text:name,cls:"wd-viz-weekday"});
		for(let i=0;i<offset;i++)calendar.createSpan();
		for(let i=1;i<=last;i++){
			const key=`${month}-${String(i).padStart(2,"0")}`,count=counts.get(key)??0;
			const b=btn(calendar,String(i),`${dayLabel(key)}, ${plural(count,"arrival")}`,()=>{selection.textContent=`${dayLabel(key)}, ${plural(count,"arrival")}`;});
			b.title=b.getAttribute("aria-label")!;b.className="wd-viz-calendar-day";b.style.setProperty("--wd-density",String(count? .14+.36*count/max : 0));
			if(key===day)b.setAttribute("aria-current","date");
		}
		selection.textContent=plural([...counts.values()].reduce((a,b)=>a+b,0),"arrival");
	};picker.addEventListener("change",()=>{cfg.place=picker.value;draw();});draw();
}
function renderRhythm(parent:HTMLElement,data:ExportShape,cfg:BlockConfig):void {
	const counts=rhythmCounts(data,cfg.place),max=Math.max(1,...counts.reduce((all,row)=>all.concat(row),[]));
	const key=parent.createDiv({cls:"wd-viz-rhythm-key"});for(const hour of [0,6,12,18,24])key.createSpan({text:hourLabel(new Date(2026,0,1,hour).getTime())});key.setAttribute("aria-hidden","true");
	const grid=parent.createDiv({cls:"wd-viz-rhythm"});grid.setAttribute("role","grid");grid.setAttribute("aria-label","Recorded arrivals by weekday and hour");
	const detail=parent.createEl("p",{text:`${plural(counts.reduce((sum,row)=>sum+row.reduce((a,b)=>a+b,0),0),"arrival")}${cfg.place?` at ${cfg.place}`:""}. Choose an hour to see its count.`,cls:"wd-viz-selection"});detail.setAttribute("role","status");
	const cells:HTMLButtonElement[]=[];
	counts.forEach((row,d)=>{
		const line=grid.createDiv({cls:"wd-viz-rhythm-row"});line.setAttribute("role","row");line.createSpan({text:weekday[d].slice(0,1),cls:"wd-viz-weekday"}).setAttribute("aria-label",weekday[d]);
		row.forEach((count,h)=>{
			const text=`${weekday[d]}, ${hourLabel(new Date(2026,0,1,h).getTime())} – ${hourLabel(new Date(2026,0,1,h+1).getTime())}, ${plural(count,"arrival")}`;
			const b=btn(line,"",text,()=>{detail.textContent=text;});b.title=text;b.className="wd-viz-rhythm-cell";b.setAttribute("role","gridcell");b.tabIndex=cells.length===0?0:-1;
			b.style.setProperty("--wd-density",String(count ? .18+.72*count/max : 0));
			b.addEventListener("focus",()=>{for(const cell of cells)cell.tabIndex=cell===b?0:-1;detail.textContent=text;});
			b.addEventListener("keydown",event=>{
				const offset=event.key==="ArrowRight"?1:event.key==="ArrowLeft"?-1:event.key==="ArrowDown"?24:event.key==="ArrowUp"?-24:0;
				if(offset){event.preventDefault();cells[Math.max(0,Math.min(167,cells.indexOf(b)+offset))].focus();}
			});cells.push(b);
		});
	});
}
function renderRouteCard(parent:HTMLElement,data:ExportShape,cfg:BlockConfig,day:string,settings:IsoMeSettings,field:boolean):()=>void {
	const points=daySamples(data,day),summary=routeSummary(points);
	if(!points.length){parent.createEl("p",{text:`No recorded GPS points on ${dayLabel(day)}.`,cls:"wd-viz-empty"});return ()=>{};}
	const canvas=parent.createDiv({cls:"wd-viz-route-map"});canvas.style.height=`${Math.max(120,Math.min(480,cfg.height??200))}px`;
	let disposed=false;
	const map=L.map(canvas,{zoomControl:true,attributionControl:true,scrollWheelZoom:false});
	const tiles=resolveTileLayer(settings,cfg);if(!addBasemap(map,tiles,message=>{if(disposed)return;const notice=parent.createEl("p",{text:message,cls:"iso-me-basemap-notice"});notice.setAttribute("role","status");canvas.before(notice);}))canvas.addClass("wd-viz-map-local");
	if(quietStreets(tiles.url,cfg.streets,settings.streets))canvas.addClass("wd-quiet-streets");
	const layer=L.layerGroup().addTo(map),color=cssColor(parent,"--wd-route","#7852ee"),fill=cssColor(parent,"--wd-on",color),halo=cssColor(parent,"--wd-paper","#ffffff");
	const stride=Math.max(1,Math.ceil(points.length/4000));
	for(const segment of summary.segments)if(segment.length>1){const sampled=segment.filter((_,i)=>i===0||i===segment.length-1||i%stride===0);L.polyline(sampled.map(p=>[p.latitude,p.longitude] as L.LatLngTuple),{color,weight:3,opacity:1,dashArray:field?"1 6":undefined,lineCap:"round",lineJoin:"round"}).addTo(layer);}
	const coordinate=(p:LocationPoint):L.LatLngTuple=>[p.latitude,p.longitude];
	const cursor=L.circleMarker(coordinate(points[0]),{radius:9,color:halo,weight:2.5,fillColor:fill,fillOpacity:1}).addTo(layer);
	let fitted=false,index=0,running=false,timer:number|undefined;
	const fit=()=>{if(disposed)return;const rect=canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;map.invalidateSize({pan:false});if(!fitted){if(points.length===1)map.setView(coordinate(points[0]),cfg.zoom??14);else map.fitBounds(L.latLngBounds(points.map(coordinate)),{padding:[16,16],maxZoom:16,animate:false});fitted=true;}};
	parent.createEl("p",{text:[kmLabel(summary.meters/1000),plural(points.length,"GPS point"),summary.gaps?plural(summary.gaps,"gap"):""].filter(Boolean).join(", "),cls:"wd-viz-caption"});
	const row=parent.createDiv({cls:"wd-viz-route-controls"});
	const play=btn(row,"Play","Play recorded route",()=>{if(disposed)return;if(running)pause();else if(points.length>1){if(index===points.length-1)index=0;running=true;play.textContent="Pause";play.setAttribute("aria-label","Pause recorded route");update();timer=window.setTimeout(tick,500);}});
	play.disabled=points.length<2;
	const slider=row.createEl("input");slider.type="range";slider.min="0";slider.max=String(points.length-1);slider.step="1";slider.setAttribute("aria-label","Recorded GPS position");
	btn(row,"Fit","Fit full recorded route",()=>{fitted=false;fit();});
	const label=parent.createEl("p",{cls:"wd-viz-route-position"});label.setAttribute("role","status");
	const pause=()=>{running=false;if(timer!==undefined)window.clearTimeout(timer);timer=undefined;play.textContent="Play";play.setAttribute("aria-label","Play recorded route");};
	const update=()=>{
		slider.value=String(index);const point=points[index],gap=index?Date.parse(point.timestamp)-Date.parse(points[index-1].timestamp):0;
		const text=`${timeLabel(Date.parse(point.timestamp))}, point ${index+1} of ${points.length}${gap>30*60000?`, after a recording gap of ${spanLabel(gap/60000)}`:""}`;
		label.textContent=text;slider.setAttribute("aria-valuetext",text);cursor.setLatLng(coordinate(point));if(index)map.panTo(coordinate(point),{animate:false});
	};
	const tick=()=>{timer=undefined;if(disposed||!running)return;if(index<points.length-1){index++;update();}if(index===points.length-1)pause();else timer=window.setTimeout(tick,500);};
	slider.addEventListener("input",()=>{if(disposed)return;pause();const value=Number(slider.value);index=Number.isFinite(value)?Math.max(0,Math.min(points.length-1,Math.round(value))):0;update();});
	const doc=canvas.ownerDocument,visibility=()=>{if(doc.hidden)pause();};doc.addEventListener("visibilitychange",visibility);
	const observer=typeof ResizeObserver!=="undefined"?new ResizeObserver(fit):null;observer?.observe(canvas);fit();update();
	return ()=>{disposed=true;pause();observer?.disconnect();doc.removeEventListener("visibilitychange",visibility);map.remove();};
}
