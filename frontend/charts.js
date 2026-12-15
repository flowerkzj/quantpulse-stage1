/* One ECharts instance keeps the three trading-day axes and data zoom in sync. */
function createDailyChart(onRange) {
  const $ = id => document.getElementById(id);
  const host = $("chart");
  const chart = echarts.init(host, null, {renderer:"canvas"});
  const UP = "#ff6175", DOWN = "#29cea1", MID = "#96a7bd", GRID = "#23303e";
  const yellow = "#f8c261", cyan = "#58bfff", violet = "#b195ff", pink = "#f390c7";
  const opts = {ma:true, boll:false, macd:true};
  const fixed = v => v == null ? "—" : v.toFixed(2);
  const signed = v => v == null ? "—" : (v > 0 ? "+" : "") + fixed(v) + "%";
  const color = x => x > 0 ? UP : x < 0 ? DOWN : MID;
  let rows = [], dates = [], start = 0, end = 0, cursor = -1, initialDays = 60;
  let volScale = 100, volUnit = "手";
  const pen = (label, value, ink, dot = false) =>
    '<span class="' + (dot ? 'dot' : '') + '" style="color:' + ink + '">' + label + ' ' + value + '</span>';
  function legends(i) {
    if (!rows[i] || cursor === i) return;
    cursor = i;
    const x = rows[i];
    const vol = n => n == null ? "—" : fixed(n / volScale);
    const parts = [];
    if (opts.ma) {
      [5,10,20,60].forEach((n,j) => parts.push(pen("MA"+n,fixed(x["ma"+n]),[yellow,cyan,violet,pink][j],true)));
    }
    if (opts.boll) {
      parts.push(pen("上轨", fixed(x.bollUpper), "#52ddda", true));
      if (!opts.ma) parts.push(pen("中轨",fixed(x.ma20),violet,true));
      parts.push(pen("下轨", fixed(x.bollLower), "#52ddda", true));
    }
    $("maLegend").innerHTML = parts.join("") || "<strong>日 K · 不复权</strong>";
    $("volLegend").innerHTML = "<strong>成交量</strong>" +
        pen("",vol(x.volume)+volUnit,color(x.close-x.open)) +
        pen("MA5",vol(x.volMa5),yellow,true) + pen("MA10",vol(x.volMa10),cyan,true) +
        (host.clientWidth > 520 ? '<span class="spike">放量 ≥ 2 倍</span>' : "");
    $("macdLegend").innerHTML = "<strong>MACD" + (host.clientWidth > 490 ? " (12, 26, 9)" : "") +
        "</strong>" + pen("DIF",fixed(x.dif),yellow,true) + pen("DEA",fixed(x.dea),cyan,true) +
        pen("柱",fixed(x.macd),color(x.macd));
  }
  function tooltip(items) {
    // Zoom can invalidate a filtered series index while the pointer is stationary.
    const byDate = dates.indexOf(items[0]?.axisValue);
    const i = byDate >= 0 ? byDate : items[0]?.dataIndex, row = rows[i];
    if (!row) return "";
    legends(i);
    const line = (key,val,ink) => '<div style="display:flex;justify-content:space-between;gap:18px;color:#9fb1c8">'+
        key + '<b style="color:'+(ink || "#e3ecfa")+';font-weight:550">' + val + '</b></div>';
    const priceInfo = [["开盘","open"],["最高","high"],["最低","low"],["收盘","close"]]
      .map(([label,field]) => line(label,fixed(row[field]),color(row.prevClose ? row[field]-row.prevClose : 0))).join("");
    return '<div style="font:12px/1.75 Segoe UI,Microsoft YaHei,sans-serif;min-width:132px">'+
      '<b style="font-size:13px;color:#f0f6ff">'+row.date+"</b>"+priceInfo+
      line("涨跌幅",signed(row.pct),color(row.pct))+line("成交量",fixed(row.volume/volScale)+volUnit)+
      line("对比前5日均量",row.volumeRatio==null?"—":fixed(row.volumeRatio)+"×",row.volumeSpike?yellow:MID)+"</div>";
  }
  function render() {
    if (!rows.length || !host.clientWidth) return;
    const w=host.clientWidth, h=host.clientHeight;
    const small=w<590, narrow=w<420, showMacd=opts.macd;
    const top=small && opts.ma && opts.boll ? 59 : narrow && opts.ma ? 47 : 38;
    const gap=narrow ? 44 : 34;
    const available=Math.max(140,h-top-gap*(showMacd?2:1)-56);
    const priceH=Math.round(available*(showMacd?0.585:0.77)), volH=Math.round(available*(showMacd?0.18:0.23));
    const bottom1=top+priceH, bottom2=bottom1+gap+volH;
    const left=small?11:20, right=small?56:72;
    const grid=[{top,height:priceH,left,right},{top:bottom1+gap,height:volH,left,right}];
    if (showMacd) grid.push({top:bottom2+gap,height:available-priceH-volH,left,right});
    $("maLegend").style.top="9px";
    $("volLegend").style.top=bottom1+8+"px";
    $("macdLegend").style.top=bottom2+8+"px";
    $("macdLegend").hidden=!showMacd;
    const indices=grid.map((_,i)=>i);
    const xAxis=indices.map(i=>({
      type:"category",gridIndex:i,data:dates,boundaryGap:true,axisTick:{show:false},
      axisLine:{show:true,onZero:false,lineStyle:{color:GRID}},
      axisLabel:{show:i===indices.length-1,margin:9,color:MID,hideOverlap:true,fontSize:11,
        formatter:s=>s.slice(5).replace("-","/")},
      axisPointer:{show:true,label:{show:i===indices.length-1,margin:4,backgroundColor:"#35485e"},
        lineStyle:{color:"#8195ae",type:"dashed",width:1},snap:true}
    }));
    // Keep a clear band around the right-hand price tag as zoom changes.
    let priceClearance=0;
    const priceMinimum=({min,max})=>{
      const pad=Math.max(0.02,(max-min)*0.12);
      priceClearance=(max-min+pad*2)*18/priceH;
      return Math.max(0,min-pad);
    };
    const priceTick=v=>Math.abs(v-rows[end].close)<priceClearance ? "" : v.toFixed(2);
    const yAxis=indices.map(i=>({
      type:"value",gridIndex:i,scale:true,position:"right",splitNumber:i===0?5:2,
      min:i===0 ? priceMinimum : i===1 ? 0 : ({min})=>Math.min(0,min),
      max:i===0 ? ({min,max})=>max+Math.max(0.02,(max-min)*0.12) : i===1 ? ({max})=>max*1.2 : ({max})=>Math.max(0,max),
      axisTick:{show:false},axisLine:{show:false},axisLabel:{margin:9,fontSize:11,color:MID,hideOverlap:true,
        showMaxLabel:i===0?null:false,
        formatter:v=>i===0 ? priceTick(v) : Number(v.toFixed(2)).toString()},
      splitLine:{show:true,lineStyle:{color:GRID,width:1,type:"dashed",opacity:0.86}},
      axisPointer:{label:{show:true,backgroundColor:"#35485e",precision:2}}
    }));
    const series=[];
    function line(label,field,axis,ink,divisor=1,dashed=false) {
      series.push({name:label,type:"line",xAxisIndex:axis,yAxisIndex:axis,silent:true,
        showSymbol:false,smooth:false,connectNulls:false,clip:true,z:4,
        lineStyle:{width:axis===0?1.45:1.25,color:ink,type:dashed?"dashed":"solid"},
        itemStyle:{color:ink},data:rows.map(x=>x[field]==null?null:x[field]/divisor)});
    }
    const current=rows[end], priceInk=color(current.close-current.open);
    series.push({type:"candlestick",name:"日 K",xAxisIndex:0,yAxisIndex:0,barMaxWidth:23,
      itemStyle:{color:UP,color0:DOWN,borderColor:UP,borderColor0:DOWN,borderColorDoji:MID},
      data:rows.map(r=>[r.open,r.close,r.low,r.high]),emphasis:{disabled:true},
      markPoint:{silent:true,symbol:"circle",symbolSize:4,itemStyle:{color:"#bac9d9"},
        label:{color:"#cad8e6",fontSize:10,formatter:p=>fixed(Number(p.value)),distance:3},
        data:[{type:"max",valueDim:"highest",label:{position:"top"}},
              {type:"min",valueDim:"lowest",label:{position:"bottom"}}]},
      markLine:{silent:true,symbol:"none",data:[{yAxis:current.close}],
        label:{position:"end",formatter:fixed(current.close),backgroundColor:priceInk,
          color:"#07151c",fontSize:11,fontWeight:600,borderRadius:3,padding:[3,4],distance:3},
        lineStyle:{color:priceInk,width:1,type:"dashed",opacity:0.85}}
    });
    if (opts.ma) [5,10,20,60].forEach((n,j)=>line("MA"+n,"ma"+n,0,[yellow,cyan,violet,pink][j]));
    if (opts.boll) {
      line("上轨","bollUpper",0,"#52ddda",1,true);
      if (!opts.ma) line("中轨","ma20",0,violet);
      line("下轨","bollLower",0,"#52ddda",1,true);
    }
    const bars=(label,axis,select,ink,opacity)=>({
      type:"bar",name:label,xAxisIndex:axis,yAxisIndex:axis,barWidth:"61%",barMaxWidth:23,
      data:rows.map(r=>({value:select(r),itemStyle:{color:ink(r),opacity}})),emphasis:{disabled:true}
    });
    series.push(bars("成交量",1,r=>r.volume/volScale,r=>color(r.close-r.open),0.82));
    series.push({name:"异常放量",type:"scatter",symbol:"diamond",symbolSize:7,symbolOffset:[0,-6],
      itemStyle:{color:yellow,opacity:1},silent:true,xAxisIndex:1,yAxisIndex:1,z:5,
      data:rows.map(r=>r.volumeSpike ? r.volume/volScale : null)});
    line("量 MA5","volMa5",1,yellow,volScale);
    line("量 MA10","volMa10",1,cyan,volScale);
    if (showMacd) {
      series.push(bars("MACD",2,r=>r.macd,r=>color(r.macd),0.86));
      line("DIF","dif",2,yellow);
      line("DEA","dea",2,cyan);
    }
    const zoom={xAxisIndex:indices,startValue:start,endValue:end,minValueSpan:Math.min(7,rows.length-1),
      filterMode:"filter",throttle:30};
    chart.setOption({backgroundColor:"transparent",animation:false,grid,xAxis,yAxis,series,
      tooltip:{trigger:"axis",confine:true,transitionDuration:0,formatter:tooltip,
        backgroundColor:"rgba(18,30,45,0.97)",borderColor:"#384e62",padding:[10,13],
        position:(point,params,dom,rect,size)=>[point[0] > size.viewSize[0]*.52 ? left+6 : size.viewSize[0]-size.contentSize[0]-right-6,top+5],
        axisPointer:{type:"cross",crossStyle:{color:"#8394ad",type:"dashed"}}},
      axisPointer:{link:[{xAxisIndex:"all"}]},
      dataZoom:[{...zoom,type:"inside",zoomOnMouseWheel:true,moveOnMouseMove:true,preventDefaultMouseMove:true},
        {...zoom,type:"slider",left,right,bottom:9,height:19,showDetail:false,brushSelect:false,
          showDataShadow:true,borderColor:"#263649",backgroundColor:"#101a28",borderRadius:4,
          fillerColor:"rgba(57,190,171,.14)",moveHandleSize:0,handleSize:"100%",
          handleStyle:{color:"#517675",borderColor:"#6bb7aa"},
          dataBackground:{lineStyle:{color:"#69839f",opacity:.8},areaStyle:{color:"#30465d",opacity:.4}},
          selectedDataBackground:{lineStyle:{color:"#47c6b0"},areaStyle:{color:"#275756"}}}]
    },{notMerge:true});
    cursor=-1;
    legends(end);
    onRange(start,end);
  }
  let pointer=null, syncTip;
  const remember=event=>{pointer={x:event.offsetX,y:event.offsetY};};
  chart.getZr().on("mousemove",remember);
  chart.getZr().on("mousewheel",remember);
  chart.on("datazoom",event=>{
    const z = event.batch?.[0] || event;
    const index = (k,fallback) => Number.isFinite(z[k]) ? Math.round(z[k]*(rows.length-1)/100) : fallback;
    start = Math.max(0,index("start",start));
    end = Math.min(rows.length-1,index("end",end));
    if (!rows[end]) return;
    const cur=rows[end], ink=color(cur.close-cur.open);
    chart.setOption({series:[{markLine:{data:[{yAxis:cur.close}],lineStyle:{color:ink},
      label:{formatter:fixed(cur.close),backgroundColor:ink}}}]});
    legends(end);
    onRange(start,end);
    // Refresh the crosshair after ECharts has rescaled all three grids.
    clearTimeout(syncTip);
    syncTip=setTimeout(()=>{
      if (pointer && chart.containPixel({gridIndex:opts.macd?[0,1,2]:[0,1]},[pointer.x,pointer.y])) {
        chart.dispatchAction({type:"updateAxisPointer",currTrigger:"mousemove",...pointer});
      } else {
        chart.dispatchAction({type:"updateAxisPointer",currTrigger:"leave"});
        legends(end);
      }
    },0);
  });
  chart.getZr().on("globalout",()=>{pointer=null;legends(end);});
  function select(days) {
    if (!rows.length) return;
    initialDays=days;
    start=Math.max(0,rows.length-days);
    end=rows.length-1;
    render();
  }
  chart.getZr().on("dblclick",()=>select(initialDays));
  host.addEventListener("keydown",event=>{
    if (!rows.length || !["ArrowRight","ArrowLeft"].includes(event.key)) return;
    event.preventDefault();
    const i=Math.min(end,Math.max(start,cursor+(event.key==="ArrowRight"?1:-1)));
    chart.dispatchAction({type:"showTip",seriesIndex:0,dataIndex:i});
    legends(i);
  });
  let frame;
  new ResizeObserver(()=>{
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>{chart.resize();render();});
  }).observe(host);
  return {
    set(data,days) {
      rows=data; dates=rows.map(x=>x.date);
      volScale=Math.max(...rows.map(x=>x.volume))>=1000000 ? 1000000 : 100;
      volUnit=volScale===100 ? "手" : "万手";
      select(days);
    },
    select, reset:()=>select(initialDays), toggle(name) {opts[name]=!opts[name];render();return opts[name];},
    visible:()=>rows.slice(start,end+1)
  };
}
