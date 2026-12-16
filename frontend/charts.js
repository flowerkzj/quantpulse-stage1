/* One ECharts instance keeps the three trading-day axes and data zoom in sync. */
function createDailyChart(onRange) {
  const $ = id => document.getElementById(id);
  const host = $("chart");
  const chart = echarts.init(host, null, {renderer:"canvas"});
  let UP, DOWN, MID, GRID, yellow, cyan, violet, pink, boll, trend, card, edge, ink, well, muted, active;
  let lineMode=false, plotWidth=0;
  const font="Inter, Segoe UI, Microsoft YaHei, sans-serif";
  function palette() {
    const style=getComputedStyle(host);
    [UP,DOWN,MID,GRID,yellow,cyan,violet,pink,boll,trend,card,edge,ink,well,muted,active]=
      ["up","down","axis","grid","yellow","cyan","violet","pink","boll","trend","card","edge","ink","well","body","accent"]
        .map(k=>style.getPropertyValue("--"+k).trim());
  }
  palette();
  const opts = {ma:true, boll:false, macd:true};
  const fixed = v => v == null ? "—" : v.toFixed(2);
  const signed = v => v == null ? "—" : (v > 0 ? "+" : "") + fixed(v) + "%";
  const color = x => x > 0 ? UP : x < 0 ? DOWN : MID;
  let rows = [], dates = [], start = 0, end = 0, cursor = -1, initialDays = 60;
  let volScale = 100, volUnit = "手";
  const pen = (label, value, ink, dot = false) =>
    '<span class="' + (dot ? 'dot' : '') + '" style="color:' + ink + '">' + (label ? '<em>'+label+'</em>' : '') + value + '</span>';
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
      parts.push(pen("上轨", fixed(x.bollUpper), boll, true));
      if (!opts.ma) parts.push(pen("中轨",fixed(x.ma20),violet,true));
      parts.push(pen("下轨", fixed(x.bollLower), boll, true));
    }
    if (lineMode) parts.unshift(pen("收盘", fixed(x.close), active, true));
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
    const line = (key,val,tint) => '<div>'+key+'<b style="color:'+(tint || ink)+'">'+val+'</b></div>';
    const priceInfo = [["开盘","open"],["最高","high"],["最低","low"],["收盘","close"]]
      .map(([label,field]) => line(label,fixed(row[field]),color(row.prevClose ? row[field]-row.prevClose : 0))).join("");
    return '<div class="chart-tip"><strong>'+row.date+"</strong>"+priceInfo+
      line("涨跌幅",signed(row.pct),color(row.pct))+line("成交量",fixed(row.volume/volScale)+volUnit)+
      line("对比前5日均量",row.volumeRatio==null?"—":fixed(row.volumeRatio)+"×",row.volumeSpike?yellow:MID)+"</div>";
  }
  // Offset labels at the first and last candles so they clear the axes on narrow screens.
  function extremes() {
    const step=plotWidth/(end-start+1);
    return ["high","low"].map((field,k)=>{
      const key=lineMode?"close":field;
      let pos=start;
      for (let i=start+1;i<=end;i++) {
        if (k ? rows[i][key]<rows[pos][key] : rows[i][key]>rows[pos][key]) pos=i;
      }
      const value=rows[pos][key], x=(pos-start+.5)*step;
      const offset=Math.min(plotWidth-26,Math.max(26,x))-x;
      return {coord:[dates[pos],value],value,label:{position:k?"bottom":"top",offset:[offset,0]}};
    });
  }
  function render() {
    if (!rows.length || !host.clientWidth) return;
    const w=host.clientWidth, h=host.clientHeight;
    const small=w<610, showMacd=opts.macd;
    const inset=parseFloat(getComputedStyle($("maLegend")).left);
    $("macdLegend").hidden=!showMacd;
    // Let actual line wrapping decide the legend height, including the mobile layout.
    cursor=-1;
    legends(end);
    const top=$("maLegend").offsetHeight+16;
    const gap=$("volLegend").offsetHeight+11;
    const macdGap=showMacd ? $("macdLegend").offsetHeight+11 : 0;
    const available=Math.max(120,h-top-gap-macdGap-47);
    const priceH=Math.round(available*(showMacd?0.67:0.81)), volH=Math.round(available*(showMacd?0.15:0.19));
    $("plot").classList.toggle("compact",priceH<223);
    const bottom1=top+priceH, bottom2=bottom1+gap+volH;
    const left=Math.max(18,inset), right=small?59:74;
    plotWidth=w-left-right;
    const grid=[{top,height:priceH,left,right},{top:bottom1+gap,height:volH,left,right}];
    if (showMacd) grid.push({top:bottom2+macdGap,height:available-priceH-volH,left,right});
    $("maLegend").style.top="8px";
    $("volLegend").style.top=bottom1+6+"px";
    $("macdLegend").style.top=bottom2+6+"px";
    const indices=grid.map((_,i)=>i);
    const tickGap=Math.max(1,Math.ceil((end-start+1)*86/Math.max(1,w-left-right)));
    const xAxis=indices.map(i=>({
      type:"category",gridIndex:i,data:dates,boundaryGap:true,axisTick:{show:false},
      splitLine:{show:true,interval:tickGap-1,lineStyle:{color:GRID,opacity:0.52}},
      axisLine:{show:true,onZero:false,lineStyle:{color:GRID}},
      axisLabel:{show:i===indices.length-1,margin:6,color:MID,hideOverlap:true,fontFamily:font,fontSize:small?10:11,interval:tickGap-1,
        formatter:s=>s.slice(5).replace("-","/")},
      axisPointer:{show:true,label:{show:i===indices.length-1,margin:4,backgroundColor:"#475569",color:"#fff",fontFamily:font},
        lineStyle:{color:MID,type:"dashed",width:1},snap:true}
    }));
    // Keep a clear band around the right-hand price tag as zoom changes.
    let priceClearance=0;
    const priceMinimum=({min,max})=>{
      const pad=Math.max(0.02,(max-min)*0.13);
      priceClearance=(max-min+pad*2)*18/priceH;
      return Math.max(0,min-pad);
    };
    const priceTick=v=>Math.abs(v-rows[end].close)<priceClearance ? "" : v.toFixed(2);
    const yAxis=indices.map(i=>({
      type:"value",gridIndex:i,scale:true,position:"right",splitNumber:i===0?Math.max(4,Math.floor(priceH/54)):2,
      min:i===0 ? priceMinimum : i===1 ? 0 : ({min})=>Math.min(0,min),
      max:i===0 ? ({min,max})=>max+Math.max(0.02,(max-min)*0.13) : i===1 ? ({max})=>max*1.2 : ({max})=>Math.max(0,max),
      axisTick:{show:false},axisLine:{show:false},axisLabel:{margin:9,fontFamily:font,fontSize:small?10:11,color:MID,hideOverlap:true,
        showMaxLabel:false,showMinLabel:i===1,
        formatter:v=>i===0 ? priceTick(v) : Number(v.toFixed(2)).toString()},
      splitLine:{show:true,lineStyle:{color:GRID,width:1,type:"solid",opacity:0.75}},
      axisPointer:{label:{show:true,backgroundColor:"#475569",color:"#fff",fontFamily:font,precision:2}}
    }));
    const series=[];
    function line(label,field,axis,ink,divisor=1,dashed=false) {
      series.push({name:label,type:"line",xAxisIndex:axis,yAxisIndex:axis,silent:true,
        showSymbol:false,smooth:false,connectNulls:false,clip:true,z:4,
        lineStyle:{width:axis===0?1.35:1.2,color:ink,opacity:.94,type:dashed?"dashed":"solid"},
        itemStyle:{color:ink},data:rows.map(x=>x[field]==null?null:x[field]/divisor)});
    }
    const current=rows[end], priceInk=lineMode?trend:color(current.close-current.open);
    const mainSeries=lineMode ? {
      type:"line",name:"收盘价",showSymbol:false,smooth:false,clip:true,
      lineStyle:{width:2.3,color:trend},itemStyle:{color:trend},
      areaStyle:{color:new echarts.graphic.LinearGradient(0,0,0,1,[
        {offset:0,color:echarts.color.modifyAlpha(trend,.43)},
        {offset:1,color:echarts.color.modifyAlpha(trend,.025)}
      ])},
      data:rows.map(r=>r.close)
    } : {
      type:"candlestick",name:"日 K",barWidth:"62%",barMaxWidth:23,
      itemStyle:{color:UP,color0:DOWN,borderColor:UP,borderColor0:DOWN,borderColorDoji:MID},
      data:rows.map(r=>[r.open,r.close,r.low,r.high])
    };
    series.push({...mainSeries,xAxisIndex:0,yAxisIndex:0,emphasis:{disabled:true},
      markPoint:{silent:true,symbol:"circle",symbolSize:4,itemStyle:{color:muted},
        label:{color:muted,fontSize:11,fontFamily:font,formatter:p=>fixed(Number(p.value)),distance:3},
        data:extremes()},
      markLine:{silent:true,symbol:"none",data:[{yAxis:current.close}],
        label:{position:"end",formatter:fixed(current.close),backgroundColor:priceInk,
          color:lineMode||document.documentElement.dataset.theme==="light"?"#fff":"#061425",fontFamily:font,
          fontSize:small?10:11,fontWeight:630,opacity:1,borderRadius:3,padding:[4,small?3:6],distance:4},
        lineStyle:{color:priceInk,width:1,type:[3,4],opacity:1}}
    });
    if (opts.ma) [5,10,20,60].forEach((n,j)=>line("MA"+n,"ma"+n,0,[yellow,cyan,violet,pink][j]));
    if (opts.boll) {
      line("上轨","bollUpper",0,boll,1,true);
      if (!opts.ma) line("中轨","ma20",0,violet);
      line("下轨","bollLower",0,boll,1,true);
    }
    const bars=(label,axis,select,ink,opacity)=>({
      type:"bar",name:label,xAxisIndex:axis,yAxisIndex:axis,barWidth:"61%",barMaxWidth:23,
      data:rows.map(r=>({value:select(r),itemStyle:{color:ink(r),opacity,borderRadius:axis===1?[1.5,1.5,0,0]:0}})),emphasis:{disabled:true}
    });
    series.push(bars("成交量",1,r=>r.volume/volScale,r=>color(r.close-r.open),0.67));
    series.push({name:"异常放量",type:"scatter",symbol:"diamond",symbolSize:7,symbolOffset:[0,-6],
      itemStyle:{color:yellow,opacity:1},silent:true,xAxisIndex:1,yAxisIndex:1,z:5,
      data:rows.map(r=>r.volumeSpike ? r.volume/volScale : null)});
    line("量 MA5","volMa5",1,yellow,volScale);
    line("量 MA10","volMa10",1,cyan,volScale);
    if (showMacd) {
      series.push(bars("MACD",2,r=>r.macd,r=>color(r.macd),0.76));
      line("DIF","dif",2,yellow);
      line("DEA","dea",2,cyan);
    }
    const zoom={xAxisIndex:indices,startValue:start,endValue:end,minValueSpan:Math.min(7,rows.length-1),
      filterMode:"filter",throttle:30};
    chart.setOption({backgroundColor:"transparent",animation:false,grid,xAxis,yAxis,series,
      tooltip:{trigger:"axis",confine:true,transitionDuration:0,formatter:tooltip,
        backgroundColor:card,borderColor:edge,borderWidth:1,padding:small||priceH<223?[6,10]:[10,14],
        extraCssText:"box-shadow:0 10px 36px #02091d2b;border-radius:10px;",
        position:(point,params,dom,rect,size)=>[point[0] > size.viewSize[0]*.52 ? left+6 : size.viewSize[0]-size.contentSize[0]-right-6,top+5],
        axisPointer:{type:"cross",crossStyle:{color:MID,type:"dashed"}}},
      axisPointer:{link:[{xAxisIndex:"all"}]},
      dataZoom:[{...zoom,type:"inside",zoomOnMouseWheel:true,moveOnMouseMove:true,preventDefaultMouseMove:true},
        {...zoom,type:"slider",left,right,bottom:6,height:15,showDetail:false,brushSelect:false,
          showDataShadow:true,borderColor:"transparent",backgroundColor:well,borderRadius:2,
          fillerColor:echarts.color.modifyAlpha(trend,.18),moveHandleSize:0,handleSize:"98%",
          handleStyle:{color:trend,borderColor:trend},emphasis:{handleStyle:{color:active}},
          dataBackground:{lineStyle:{color:MID,opacity:.7},areaStyle:{color:MID,opacity:.13}},
          selectedDataBackground:{lineStyle:{color:trend},areaStyle:{color:trend,opacity:.18}}}]
    },{notMerge:true});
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
    const cur=rows[end], ink=lineMode?trend:color(cur.close-cur.open);
    chart.setOption({series:[{markPoint:{data:extremes()},markLine:{data:[{yAxis:cur.close}],lineStyle:{color:ink},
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
    setView(view) {
      lineMode=view==="line";
      host.setAttribute("aria-label",(lineMode?"收盘线":"日 K 线")+"与成交量图。可使用方向键查看相邻交易日。");
      render();
    },
    applyPalette() {palette();render();},
    select, reset:()=>select(initialDays), toggle(name) {opts[name]=!opts[name];render();return opts[name];},
    visible:()=>rows.slice(start,end+1)
  };
}

// All series share the stock's visible trading dates. A missing first close
// cannot be replaced with the next available day without shifting the baseline.
function intervalReturns(closes) {
  const first=closes[0];
  return closes.map(value=>first>0 && value>0 ? 100*(value/first-1) : null);
}

function createReturnChart(host) {
  const chart=echarts.init(host,null,{renderer:"canvas"});
  const style=getComputedStyle(host);
  const css=key=>style.getPropertyValue("--"+key).trim();
  const format=v=>v==null || v==="-" ? "—" : (v>0?"+":"")+Number(v).toFixed(2)+"%";
  new ResizeObserver(()=>{
    if (host.clientWidth && host.clientHeight) chart.resize();
  }).observe(host);

  return function render(dates,name,stock,benchmark,index) {
    const blue=css("trend"), gray=css("muted"), rule=css("rule");
    const line={type:"line",showSymbol:dates.length===1,symbol:"circle",symbolSize:5,connectNulls:false};
    host.setAttribute("aria-label",name+"与"+benchmark+"的区间涨跌幅对比，实线为个股，虚线为指数");
    chart.setOption({
      animation:false,textStyle:{fontFamily:"Inter, Microsoft YaHei, sans-serif"},
      grid:{top:10,right:5,bottom:10,left:42},
      xAxis:{type:"category",data:dates,boundaryGap:false,show:false},
      yAxis:{
        type:"value",splitNumber:3,axisLabel:{color:css("axis"),fontSize:10.5,margin:7,hideOverlap:true,
          formatter:v=>Number(v.toFixed(2))+"%"},
        splitLine:{lineStyle:{color:rule,type:"dashed"}}
      },
      tooltip:{trigger:"axis",confine:true,renderMode:"richText",transitionDuration:0,
        backgroundColor:css("card"),borderColor:css("edge"),padding:[5,8],
        textStyle:{fontSize:11,color:css("ink")},axisPointer:{type:"line",lineStyle:{color:gray,type:"dashed"}},
        valueFormatter:format},
      series:[
        {...line,name,data:stock,color:blue,lineStyle:{width:1.9,color:blue},
          areaStyle:{origin:"start",color:new echarts.graphic.LinearGradient(0,0,0,1,[
            {offset:0,color:echarts.color.modifyAlpha(blue,.28)},
            {offset:1,color:echarts.color.modifyAlpha(blue,.01)}
          ])}},
        {...line,name:benchmark,data:index,color:gray,lineStyle:{width:1.5,type:"dashed",color:gray}}
      ]
    },{notMerge:true});
  };
}
