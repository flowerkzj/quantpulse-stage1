(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const put = (id,value) => {$(id).textContent=value;};
  const fixed = v => v == null ? "—" : v.toFixed(2);
  const signed = v => v == null ? "—" : (v>0?"+":"") + fixed(v);
  const percent = v => v == null ? "—" : signed(v) + "%";
  const tone = v => v>0 ? "pos" : v<0 ? "neg" : "";
  const price = v => v == null ? "—" : v.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});

  const defaults = ["600519","300750","002594","601899","000001"];
  const benchmarks = {sh000001:"上证指数",sz399001:"深证成指",sz399006:"创业板指"};
  const watchData=new Map(), indexData=new Map(), pending=new Set();
  let favorites=defaults.slice(), current, period=60, visibleStart=0, visibleEnd=0;
  let requestId=0, searchId=0, active=-1, searchTimer, toastTimer, adding=false;
  try {
    const stored=JSON.parse(localStorage.getItem("qp.watch.v3"));
    if (Array.isArray(stored)) favorites=[...new Set(stored.filter(v=>/^\d{6}$/.test(v)))].slice(0,16);
  } catch { /* localStorage may be disabled */ }
  const chart=createDailyChart((a,b)=>{
    visibleStart=a;visibleEnd=b;
    document.querySelectorAll("[data-days]").forEach(btn=>{
      btn.setAttribute("aria-pressed",String(b===current.series.length-1 &&
        (b-a+1===Number(btn.dataset.days) || (current.count<period && a===0 && Number(btn.dataset.days)===period))));
    });
    compare();
  });
  const make=(tag,cls,value)=>{
    const el=document.createElement(tag);
    if (cls) el.className=cls;
    if (value!=null) el.textContent=value;
    return el;
  };
  // Local pictograms identify familiar securities. Others use their first character.
  const icons = {
    "600519":"bottle","000858":"bottle","000568":"bottle","300750":"power",
    "002594":"car","601899":"peak","000001":"bank","600036":"bank","601398":"bank",
    "601288":"bank","601939":"bank","601988":"bank"
  };
  function emblem(code,name) {
    const kind=icons[code], badge=make("span","badge");
    badge.setAttribute("aria-hidden","true");
    badge.dataset.kind=kind || "initial";
    if (kind) {
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
      const use=document.createElementNS(svg.namespaceURI,"use");
      use.setAttribute("href","#i-"+kind);
      svg.append(use);badge.append(svg);
    } else {
      badge.textContent=(name.replace(/^[*＊]?(?:ST|N|C)(?=[\u3400-\u9fff])/i,"")||name)[0];
    }
    return badge;
  }
  function notify(text) {
    clearTimeout(toastTimer);
    put("toast",text); $("toast").hidden=false;
    toastTimer=setTimeout(()=>{$("toast").hidden=true;},2600);
  }
  async function api(path,params) {
    const ctrl=new AbortController(), timeout=setTimeout(()=>ctrl.abort(),35000);
    try {
      const response=await fetch("/api/"+path+"?"+new URLSearchParams(params),{signal:ctrl.signal,cache:"no-store"});
      const data=await response.json();
      if (!response.ok) throw new Error(data.detail||"无法加载行情");
      return data;
    } finally { clearTimeout(timeout); }
  }
  function setQuote(data) {
    const row=data.last;
    $("quote").hidden=false;
    put("name",data.name);put("code",data.symbol);put("exchange",data.exchange);
    $("emblem").replaceChildren(emblem(data.code,data.name));
    $("dayRange").style.setProperty("--position",(row.high===row.low ? 50 : 100*(row.close-row.low)/(row.high-row.low))+"%");
    $("dayRange").title="日内最低 "+price(row.low)+" · 收盘 "+price(row.close)+" · 最高 "+price(row.high);
    put("price",price(row.close));put("delta",signed(row.change));put("pct",percent(row.pct));
    $("latest").className="latest "+tone(row.change);
    for (const id of ["open","high","low"]) {
      put(id,price(row[id]));
      $(id).className=tone(row.prevClose ? row[id]-row.prevClose : 0);
    }
    put("prev",price(row.prevClose));
    put("volume",(data.volumeEstimated?"≈":"")+(row.volume>=1000000?fixed(row.volume/1000000)+"万手":fixed(row.volume/100)+"手"));
    $("volume").title=(data.volumeEstimated?"约 ":"")+row.volume.toLocaleString("zh-CN")+" 股";
    put("amplitude",row.amplitude==null?"—":fixed(row.amplitude)+"%");
    const old=data.state==="stale";
    put("session","交易日 "+row.date);
    put("provider",data.source+" · 不复权"+(old?" · 历史缓存":data.state==="cached"?" · 缓存":""));
    const pulled=data.fetchedAt.slice(0,19);
    put("stamp","获取于 "+(pulled.slice(0,10)===row.date?"":pulled.slice(5,10)+" ")+pulled.slice(11));
    $("stamp").title="北京时间 "+pulled.replace("T"," ");
    $("source").title="行情获取时间 "+data.fetchedAt.slice(0,19).replace("T"," ")+"（北京时间）";
    $("source").className=old?"old":"";
    $("alert").hidden=!old;
    if (old) put("alert","行情源暂时不可用，当前为历史缓存。"+$("source").title);
    $("notices").href="./announcements.html?q="+data.code;
    document.title=data.name+" "+data.code+" · QuantPulse 行情看板";
    history.replaceState(null,"","?symbol="+data.code);
    setStar();
  }
  function setStar(){
    const saved=favorites.includes(current?.code);
    $("favorite").setAttribute("aria-pressed",String(saved));
    $("favorite").title=saved?"移出自选":"加入自选";
    $("favorite").setAttribute("aria-label",$("favorite").title);
  }
  function toggleFavorite(code,onlyAdd=false) {
    if (favorites.includes(code)) {
      if (onlyAdd) {notify("已在自选列表中");return;}
      favorites=favorites.filter(v=>v!==code);
      notify("已移出自选");
    } else {
      if (favorites.length>=16) {notify("自选最多 16 只，请先移除其他股票");return;}
      favorites.unshift(code);
      notify("已加入自选");
    }
    try {localStorage.setItem("qp.watch.v3",JSON.stringify(favorites));} catch {notify("本次变更仅在本页有效");}
    setStar(); drawWatch();
  }
  function sparkline(points,code,change){
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 90 36");
    svg.setAttribute("preserveAspectRatio","none");
    svg.setAttribute("aria-hidden","true");
    svg.setAttribute("class","spark "+tone(change));
    const vals=points.slice(-20).map(v=>v[1]);
    const min=Math.min(...vals),max=Math.max(...vals);
    const path=vals.map((v,i)=>(i?"L":"M")+(2+86*i/Math.max(1,vals.length-1)).toFixed(1)+
      " "+(max===min?18:31-26*(v-min)/(max-min)).toFixed(1)).join(" ");
    const tipX=vals.length===1?2:88,tipY=max===min?18:31-26*(vals[vals.length-1]-min)/(max-min);
    const id="fade"+code;
    svg.innerHTML='<defs><linearGradient id="'+id+'" x1="0" x2="0" y1="0" y2="1">'+
      '<stop offset="0%" stop-color="currentColor" stop-opacity=".30"/><stop offset="100%" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>'+
      '<path d="'+path+' L88 36 L2 36 Z" fill="url(#'+id+')"/><path d="'+path+'" fill="none" stroke="currentColor" stroke-width="1.75" vector-effect="non-scaling-stroke"/>'+
      '<circle cx="'+tipX+'" cy="'+tipY+'" r="2.1" fill="currentColor"/>';
    return svg;
  }
  function drawWatch() {
    put("count",favorites.length);
    const list=$("watchList");
    if (!favorites.length) {
      list.replaceChildren(make("p","empty-list","点击股票名称旁的星标加入自选"));return;
    }
    list.replaceChildren(...favorites.map(code=>{
      const data=watchData.get(code);
      const btn=make("button","watch-row");
      if (code===current?.code) btn.setAttribute("aria-current","true");
      const label=make("span","label");
      label.append(make("b","",data?.name||code),make("small","",data?data.symbol:pending.has(code)?"加载中…":"点击重试"));
      if (data) btn.append(emblem(data.code,data.name));
      btn.append(label);
      if (data) {
        const last=data.last;
        btn.title=last.date+" · "+data.source+" · 近 20 日收盘走势"+(data.state==="stale"?" · 历史缓存":"");
        const quoteLabel=make("span","watch-price");
        quoteLabel.append(make("b","",price(last.close)),make("small",tone(last.pct),percent(last.pct)));
        btn.append(sparkline(data.series,code,last.pct),quoteLabel);
        if (data.state==="stale") label.lastChild.textContent+=" · 旧";
      }
      btn.onclick=()=>load(code);
      return btn;
    }));
  }
  function compare() {
    if (!current) return;
    const a=current.series[visibleStart],b=current.series[visibleEnd];
    if (!a||!b) return;
    put("range",a.date.slice(5).replace("-","/")+" – "+b.date.slice(5).replace("-","/"));
    $("range").title=a.date+" 至 "+b.date+" · 首尾收盘价变化";
    const rows=[[current.name,100*(b.close/a.close-1)]];
    for (const [id,name] of Object.entries(benchmarks)){
      const series=indexData.get(id);
      const first=series?.get(a.date),last=series?.get(b.date);
      rows.push([name,first&&last?100*(last/first-1):null]);
    }
    const max=Math.max(.01,...rows.map(([,v])=>Math.abs(v||0)));
    $("bench").replaceChildren(...rows.map(([name,pct])=>{
      const item=make("div","peer"),track=make("div","track"),bar=make("i",tone(pct));
      const size=Math.abs(pct||0)*50/max;
      bar.style.width=size+"%";bar.style.left=(pct<0?50-size:50)+"%";
      track.append(bar);item.append(make("span","",name),track,make("strong",tone(pct),percent(pct)));
      item.title=pct==null?"该区间缺少可对齐的收盘价":name+" · "+$("range").title;
      return item;
    }));
  }
  async function side(force=false){
    const todo=[...Object.keys(benchmarks),...favorites.filter(code=>code!==current?.code)];
    const tasks=todo.filter(id=>!pending.has(id) && (force || !(id in benchmarks?indexData:watchData).has(id)));
    tasks.forEach(id=>pending.add(id));drawWatch();
    async function next(){
      while (tasks.length) {
        const id=tasks.shift(),index=id in benchmarks;
        try {
          const item=await api("stock",{symbol:id,kind:index?"index":"stock",days:index?300:20,compact:1,refresh:force?1:0});
          if (index) indexData.set(id,new Map(item.series));
          else watchData.set(id,item);
        } catch { (index?indexData:watchData).delete(id); }
        finally { pending.delete(id); if (index) compare(); else drawWatch(); }
      }
    }
    await Promise.all([next(),next(),next()]);
  }
  async function load(query,force=false,save=false) {
    if (!query.trim()) return;
    const token=++requestId;
    hideSuggestions();
    adding=false;
    $("overlay").hidden=false;
    $("overlay").querySelector("i").hidden=false;
    $("overlay").querySelector("span").textContent="正在获取日线行情…";
    $("alert").hidden=true;
    $("reload").disabled=$("csv").disabled=true;
    try {
      const data=await api("stock",{symbol:query.trim(),days:250,refresh:force?1:0});
      if (token!==requestId) return;
      current=data;
      watchData.set(data.code,{...data,series:data.series.slice(-20).map(r=>[r.date,r.close])});
      setQuote(data);
      chart.set(data.series,period);
      $("overlay").hidden=true;
      $("symbol").value="";
      $("symbol").blur();
      if (save) toggleFavorite(data.code,true);
      side(force);
    } catch(err) {
      if (token!==requestId) return;
      const reason=err.name==="AbortError"?"行情查询超时，请稍后重试。":err.message;
      if (current) {
        $("overlay").hidden=true;
        $("alert").hidden=false;put("alert",reason+" 目前仍显示 "+current.name+"。");
      } else {
        $("overlay").querySelector("i").hidden=true;
        $("overlay").querySelector("span").textContent=reason;
        side();
      }
    } finally {
      if (token===requestId) {$("reload").disabled=false;$("csv").disabled=!current;}
    }
  }
  const box=$("symbol"), menu=$("matches");
  function hideSuggestions() {
    clearTimeout(searchTimer); searchId++; active=-1;
    menu.hidden=true;menu.replaceChildren();
    box.setAttribute("aria-expanded","false");box.removeAttribute("aria-activedescendant");
    box.placeholder="搜索股票代码 / 简称 / 拼音";
  }
  function search() {
    const id=++searchId;
    active=-1;clearTimeout(searchTimer);
    menu.replaceChildren();
    searchTimer=setTimeout(async()=>{
      const q=box.value.trim();
      try {
        const {items}=await api("stocks",{q});
        if (id!==searchId) return;
        menu.replaceChildren(...items.map((item,i)=>{
          const row=make("div","pick");
          row.id="pick-"+i;row.dataset.code=item.code;row.setAttribute("role","option");
          row.append(make("span","",item.name),make("span","",item.symbol));
          row.onclick=()=>load(item.code,false,adding);return row;
        }));
        if (!items.length) menu.append(make("div","no-match","没有匹配项，请检查代码或简称"));
        menu.hidden=false;box.setAttribute("aria-expanded","true");
      } catch {if (id===searchId) hideSuggestions();}
    },qDelay());
  }
  function qDelay() {return box.value?160:0;}
  box.onfocus=box.oninput=search;
  box.onkeydown=event=>{
    if (event.isComposing) return;
    if (event.key==="Escape") {hideSuggestions();adding=false;box.blur();return;}
    if (!["ArrowUp","ArrowDown"].includes(event.key)) return;
    const picks=menu.querySelectorAll(".pick");
    if (!picks.length) return;
    event.preventDefault();
    active=event.key==="ArrowDown"?(active+1)%picks.length:active<=0?picks.length-1:active-1;
    picks.forEach((item,i)=>item.setAttribute("aria-selected",String(i===active)));
    box.setAttribute("aria-activedescendant",picks[active].id);
  };
  $("search").onsubmit=e=>{
    e.preventDefault();
    const first=menu.querySelector(".pick");
    const raw=box.value.trim();
    const fromList=active>=0?menu.children[active]?.dataset.code:null;
    const query=fromList||(/^[a-z]+$/i.test(raw)&&first?first.dataset.code:raw);
    if (query) load(query,false,adding);else box.focus();
  };
  document.addEventListener("pointerdown",e=>{
    if (!$("search").contains(e.target) && !$("add").contains(e.target)) {
      hideSuggestions();adding=false;
    }
  });
  $("add").onclick=()=>{
    adding=true;box.value="";box.placeholder="搜索并加入自选";
    box.focus();search();
  };
  $("favorite").onclick=()=>{if(current) toggleFavorite(current.code);};
  $("reload").onclick=()=>load(current?.code||"600519",true);
  $("reset").onclick=()=>chart.reset();
  document.querySelectorAll("[data-days]").forEach(btn=>btn.onclick=()=>{
    period=Number(btn.dataset.days);chart.select(period);
  });
  document.querySelectorAll("[data-layer]").forEach(btn=>btn.onclick=()=>{
    btn.setAttribute("aria-pressed",String(chart.toggle(btn.dataset.layer)));
  });
  const views=document.querySelectorAll("[data-view]");
  views.forEach(btn=>btn.onclick=()=>{
    views.forEach(item=>item.setAttribute("aria-pressed",String(item===btn)));
    chart.setView(btn.dataset.view);
  });
  document.addEventListener("quantpulse:theme",chart.applyPalette);
  $("expand").onclick=()=>{
    const big=document.body.classList.toggle("big");
    $("expand").querySelector("use").setAttribute("href",big?"#i-shrink":"#i-expand");
    $("expand").title=big?"退出放大":"放大图表";
    $("expand").setAttribute("aria-label",$("expand").title);
  };
  document.onkeydown=e=>{
    if ($("guide").open) return;
    if (e.key==="Escape" && document.body.classList.contains("big")) $("expand").click();
    if (e.key==="/" && document.activeElement!==box && !document.body.classList.contains("big")) {
      e.preventDefault();box.focus();
    }
  };
  $("help").onclick=()=>$("guide").showModal();
  $("closeHelp").onclick=()=>$("guide").close();
  $("csv").onclick=()=>{
    const rows=chart.visible();
    if (!rows.length) return;
    const fields=["date","open","high","low","close","volume","pct","ma5","ma10","ma20","ma60",
      "bollUpper","bollLower","dif","dea","macd","volMa5","volMa10","volumeRatio"];
    const lines=["日期,开盘,最高,最低,收盘,成交量(股),涨跌幅(%),MA5,MA10,MA20,MA60,BOLL上轨,BOLL下轨,DIF,DEA,MACD,成交量MA5,成交量MA10,前5日均量倍数",
      ...rows.map(row=>fields.map(field=>row[field]??"").join(","))];
    const link=document.createElement("a");
    link.href=URL.createObjectURL(new Blob(["\ufeff"+lines.join("\r\n")],{type:"text/csv;charset=utf-8"}));
    link.download=current.symbol+"_"+rows[0].date+"_"+rows.at(-1).date+".csv";
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1500);
  };
  load(new URLSearchParams(location.search).get("symbol")?.trim()||"600519");
})();
