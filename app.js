/* RaceBox PRO - Full Fixed JS with Auto Stop per Mode */
(() => {
  // CONFIG
  const CONFIG = {
    GHOST_THRESHOLD_KMH: 2.2,
    START_THRESHOLD_KMH: 2.2,
    START_WINDOW_MS: 300,
    SPEED_SMOOTH_ALPHA: 0.25,
    HEADING_MAX_DEG: 45,
    REBUILD_SPEED_MAX_DT: 1200,
    ROLL_OUT_M: 0.3048,
    ACCURACY_ALLOW: 120,
    GRAPH_MAX_POINTS: 240
  };

  // DOM elements
  const armBtn = document.getElementById('armBtn');
  const stopBtn = document.getElementById('stopBtn');
  const resetBtn = document.getElementById('resetBtn');
  const saveBtn = document.getElementById('saveBtn');
  const exportBtn = document.getElementById('exportBtn');
  const rolloutChk = document.getElementById('rollout');
  const statusBar = document.getElementById('status');
  const speedDisplay = document.getElementById('speedDisplay');
  const distanceEl = document.getElementById('distance');
  const timeEl = document.getElementById('time');
  const avgEl = document.getElementById('avg');
  const accEl = document.getElementById('accuracy');
  const peakEl = document.getElementById('peak');
  const spk = document.getElementById('spk');
  const distk = document.getElementById('distk');
  const timek = document.getElementById('timek');
  const runResults = document.getElementById('runResults');
  const rawRun = document.getElementById('rawRun');
  const historyTableBody = document.querySelector('#historyTable tbody');
  const speedGraph = document.getElementById('speedGraph');
  const ctx = speedGraph ? speedGraph.getContext('2d') : null;
  const modeSelect = document.getElementById('modeSelect');
  const estimateBtn = document.getElementById('estimateBtn');
  const massInput = document.getElementById('massInput');
  const estMarker = document.getElementById('estMarker');
  const estimateResult = document.getElementById('estimateResult');
  const dynoHP = document.getElementById('dynoHP');
  const dynoHP_RPM = document.getElementById('dynoHP_RPM');
  const saveDynoBtn = document.getElementById('saveDynoBtn');
  const dynoResult = document.getElementById('dynoResult');

  // State
  let watchId = null, armed=false, running=false, finished=false;
  let startPos=null, lastPos=null, lastHeading=null, cumulative=0;
  let startTime=null, peakSpeed=0, peakG=0;
  let samples=[], graphSamples=[], history=JSON.parse(localStorage.getItem('rb_history')||'[]');
  let marks={};

  const MILESTONES=[20,100,201,402];

  function lowPass(prev, cur, alpha){ return alpha*cur + (1-alpha)*prev; }

  function setStatus(s){ if(statusBar) statusBar.textContent = s; }

  function resetMarks(){ marks={}; MILESTONES.forEach(m=>marks[m]=null); }

  function resetUI(){
    if(distanceEl) distanceEl.textContent='0.00 m';
    if(timeEl) timeEl.textContent='0.000 s';
    if(speedDisplay) speedDisplay.textContent='0.0 km/h';
    if(avgEl) avgEl.textContent='—';
    if(accEl) accEl.textContent='— m';
    if(spk) spk.textContent='0.0';
    if(distk) distk.textContent='0.00';
    if(timek) timek.textContent='0.000';
    if(runResults) runResults.innerHTML='<div style="grid-column:1/3;color:var(--muted);text-align:center">No run yet. ARM then gas to start.</div>';
    if(rawRun) rawRun.textContent='—';
    samples=[]; graphSamples=[]; peakSpeed=0; peakG=0;
    if(ctx) ctx.clearRect(0,0,speedGraph.width,speedGraph.height);
  }

  function hav(a,b){ 
    const R=6371000, r=Math.PI/180;
    const dLat=(b.latitude-a.latitude)*r;
    const dLon=(b.longitude-a.longitude)*r;
    const la=a.latitude*r, lb=b.latitude*r;
    const s1=Math.sin(dLat/2), s2=Math.sin(dLon/2);
    const h=s1*s1 + Math.cos(la)*Math.cos(lb)*s2*s2;
    return R*2*Math.atan2(Math.sqrt(h), Math.sqrt(1-h));
  }

  function headingDeg(a,b){
    const rad = Math.PI/180;
    const y = Math.sin((b.longitude-a.longitude)*rad)*Math.cos(b.latitude*rad);
    const x = Math.cos(a.latitude*rad)*Math.sin(b.latitude*rad) - Math.sin(a.latitude*rad)*Math.cos(b.latitude*rad)*Math.cos((b.longitude-a.longitude)*rad);
    const brad=Math.atan2(y,x);
    return (brad*180/Math.PI + 360)%360;
  }

  function clearGraph(){ if(!ctx) return; ctx.clearRect(0,0,speedGraph.width,speedGraph.height); ctx.fillStyle='#071226'; ctx.fillRect(0,0,speedGraph.width,speedGraph.height); }

  function drawGraph(){
    if(!ctx) return;
    clearGraph();
    const pts = graphSamples.slice(-CONFIG.GRAPH_MAX_POINTS);
    if(pts.length===0) return;
    const w = speedGraph.width, h = speedGraph.height;
    const maxSpeed = Math.max(100,...pts.map(p=>p.speed));
    ctx.lineWidth=2; ctx.strokeStyle='#64d2ff'; ctx.beginPath();
    pts.forEach((p,i)=>{
      const x = (i/(pts.length-1))*w;
      const y = h-(p.speed/maxSpeed)*h;
      if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
    });
    ctx.stroke();
    const pkY = h - (peakSpeed/maxSpeed)*h;
    ctx.setLineDash([6,4]);
    ctx.strokeStyle='rgba(255,59,48,0.18)';
    ctx.beginPath(); ctx.moveTo(0,pkY); ctx.lineTo(w,pkY); ctx.stroke();
    ctx.setLineDash([]);
  }

  function renderRunResults(){
    if(!runResults || !window._lastRun) return;
    const r=window._lastRun;
    runResults.innerHTML='';
    for(const m of MILESTONES){
      const mk = r.marks && r.marks[m];
      const div=document.createElement('div'); div.className='milestone';
      const d=document.createElement('div'); d.className='dist'; d.textContent=m+' m';
      const t=document.createElement('div'); t.className='time'; t.textContent=mk&&mk.time?mk.time.toFixed(2)+' s':'—';
      const s=document.createElement('div'); s.className='speed'; s.textContent=mk&&mk.speed?mk.speed.toFixed(2)+' km/h':'—';
      div.appendChild(d); div.appendChild(t); div.appendChild(s);
      runResults.appendChild(div);
    }
    const peakRow=document.createElement('div'); peakRow.style.gridColumn='1/3'; peakRow.style.textAlign='center'; peakRow.style.marginTop='8px';
    peakRow.innerHTML=`<div style="font-weight:800">Peak: ${r.peak?r.peak.toFixed(2)+' km/h':'—'} &nbsp; • &nbsp; Peak G: ${r.peakG?r.peakG.toFixed(2)+' g':'—'}</div>`;
    runResults.appendChild(peakRow);
  }

  function renderHistory(){
    if(!historyTableBody) return;
    historyTableBody.innerHTML='';
    history.forEach((h,i)=>{
      const tr=document.createElement('tr');
      tr.innerHTML=`<td>${i+1}</td><td>${h.mode||''}</td><td>${h.d20?h.d20.toFixed(3):''}</td><td>${h.d100?h.d100.toFixed(3):''}</td><td>${h.d201?h.d201.toFixed(3):''}</td><td>${h.d402?h.d402.toFixed(3):''}</td><td>${h.peak?h.peak.toFixed(1):''}</td><td>${new Date(h.date).toLocaleString()}</td>`;
      historyTableBody.appendChild(tr);
    });
  }

  function estimateWHP(massKg, marker){
    if(!window._lastRun || !window._lastRun.marks) return null;
    const mk = window._lastRun.marks[marker];
    if(!mk || !mk.time || !mk.speed) return null;
    const v = mk.speed/3.6, t=mk.time;
    if(t<=0 || v<=0) return null;
    const energy=0.5*massKg*v*v;
    const powerW = energy/t;
    const hp = powerW/745.7;
    return {hp,powerW,v,t};
  }

  function finishRun(){
    if(finished) return;
    finished=true; running=false; armed=false;
    setStatus('finish — run complete');
    const last = {
      mode: modeSelect?modeSelect.value:'',
      date: Date.now(),
      peak: peakSpeed,
      peakG: peakG,
      marks: JSON.parse(JSON.stringify(marks)),
      d20: marks[20]?marks[20].time:null,
      d100: marks[100]?marks[100].time:null,
      d201: marks[201]?marks[201].time:null,
      d402: marks[402]?marks[402].time:null,
      s20: marks[20]?marks[20].speed:null,
      s100: marks[100]?marks[100].speed:null,
      s201: marks[201]?marks[201].speed:null,
      s402: marks[402]?marks[402].speed:null,
      distance:cumulative,
      rollout:!!(rolloutChk && rolloutChk.checked),
      peakG: peakG
    };
    window._lastRun=last;
    renderRunResults();
    renderHistory();
    if(rawRun) rawRun.textContent=JSON.stringify(last,null,2);
    if(watchId){ try{ navigator.geolocation.clearWatch(watchId);}catch(e){}; watchId=null; }
    samples=[]; graphSamples=[];
  }

  function onPos(p){
    if(!p || !p.coords) return;
    if(finished) return;
    const c = p.coords;
    if(accEl) accEl.textContent=(c.accuracy||0).toFixed(1)+' m';

    let measuredKmh = typeof c.speed==='number'?c.speed*3.6:null;
    const now = performance.now();
    let d = 0;
    if(lastPos){
      const dtmp=hav(lastPos,{latitude:c.latitude,longitude:c.longitude});
      const hNow=lastHeading!==null?headingDeg(lastPos,{latitude:c.latitude,longitude:c.longitude}):null;
      let headingOk=true;
      if(lastHeading!==null && hNow!==null){
        const diff=Math.abs(((hNow-lastHeading+540)%360)-180);
        if(diff>CONFIG.HEADING_MAX_DEG) headingOk=false;
      }
      lastHeading=hNow;
      const dtMs = samples.length?now-samples[samples.length-1].t:0;
      if((measuredKmh===null || measuredKmh<0.5) && dtMs>0 && dtMs<=CONFIG.REBUILD_SPEED_MAX_DT && headingOk){
        measuredKmh = (dtmp/(dtMs/1000))*3.6;
      }
      d = headingOk?dtmp:0;
    }

    if(measuredKmh!==null && measuredKmh<CONFIG.GHOST_THRESHOLD_KMH) measuredKmh=0;
    const lastSpeed = samples.length?samples[samples.length-1].speed:(measuredKmh||0);
    const smooth = lowPass(lastSpeed, measuredKmh!==null?measuredKmh:lastSpeed, CONFIG.SPEED_SMOOTH_ALPHA);

    samples.push({t:now,speed:smooth});
    samples=samples.filter(s=>now-s.t<=3000);
    graphSamples.push({t:now,speed:smooth});
    if(graphSamples.length>2000) graphSamples.shift();

    if(speedDisplay) speedDisplay.textContent=smooth.toFixed(1)+' km/h';
    if(spk) spk.textContent=smooth.toFixed(1);
    if(measuredKmh!==null && measuredKmh>peakSpeed) peakSpeed=measuredKmh;
    if(peakEl) peakEl.textContent=peakSpeed?peakSpeed.toFixed(1)+' km/h':'—';

    if(samples.length>1){
      const prev=samples[samples.length-2];
      const dt=(now-prev.t)/1000;
      if(dt>0){
        const dv=(smooth-prev.speed)/3.6;
        const accel=dv/dt;
        const g=accel/9.80665;
        if(g>peakG) peakG=g;
        const peakGEl=document.getElementById('peakG');
        if(peakGEl) peakGEl.textContent=peakG?peakG.toFixed(2)+' g':'—';
      }
    }

    drawGraph();

    if(!armed){
      lastPos={latitude:c.latitude,longitude:c.longitude};
      return;
    }

    if(!startPos){
      if(c.accuracy<=CONFIG.ACCURACY_ALLOW){
        startPos={latitude:c.latitude,longitude:c.longitude};
        lastPos=startPos; lastHeading=null;
        setStatus('armed — waiting throttle');
      } else { setStatus('arming — waiting GPS accuracy'); }
      lastPos={latitude:c.latitude,longitude:c.longitude};
      return;
    }

    const nowMs=performance.now();
    const recent=samples.filter(s=>nowMs-s.t<=CONFIG.START_WINDOW_MS);
    const ready = recent.length>0 && recent.every(s=>s.speed>=CONFIG.START_THRESHOLD_KMH);

    if(!running){
      if(ready){
        running=true; startTime=now; cumulative=0; peakSpeed=smooth; samples=[{t:now,speed:smooth}]; resetMarks();
        setStatus('running');
      } else { setStatus('armed — waiting throttle'); }
      lastPos={latitude:c.latitude,longitude:c.longitude};
      return;
    }

    cumulative+=d;
    if(distanceEl) distanceEl.textContent=cumulative.toFixed(2)+' m';
    if(distk) distk.textContent=cumulative.toFixed(2);
    const elapsed=(now-startTime)/1000;
    if(timeEl) timeEl.textContent=elapsed.toFixed(3)+' s';
    if(timek) timek.textContent=elapsed.toFixed(3);
    const avg=elapsed>0?(cumulative/elapsed)*3.6:0;
    if(avgEl) avgEl.textContent=avg.toFixed(1)+' km/h';

    const rolloutOffset=(rolloutChk && rolloutChk.checked)?CONFIG.ROLL_OUT_M:0;

    for(const m of MILESTONES){
      if(!marks[m] && cumulative>=(m-rolloutOffset)){
        marks[m]={time:elapsed,speed:smooth};
        renderRunResults();
      }
    }

    // AUTO STOP sesuai mode
    const mode = modeSelect?modeSelect.value:'';
    if((mode==='201' && cumulative>=(201-rolloutOffset)) ||
       (mode==='402' && cumulative>=(402-rolloutOffset)) ||
       (mode==='0-100' && peakSpeed>=100) ||
       (mode==='0-140' && peakSpeed>=140) ||
       (mode==='60-100' && samples.slice(-10).some(s=>s.speed>=60) && samples.slice(-10).some(s=>s.speed>=100))){
      finishRun();
    }

    lastPos={latitude:c.latitude,longitude:c.longitude};
  }

  // UI Handlers
  function arm(){
    if(armed){
      armed=false; running=false; finished=false; startPos=null; lastPos=null; lastHeading=null;
      cumulative=0; startTime=null; peakSpeed=0; peakG=0; samples=[]; graphSamples=[]; resetMarks();
      if(watchId){ navigator.geolocation.clearWatch(watchId); watchId=null; }
      setStatus('idle'); resetUI(); return;
    }
    if(!('geolocation' in navigator)){ alert('Geolocation tidak tersedia'); return; }
    running=false; armed=true; finished=false; startPos=null; lastPos=null; lastHeading=null;
    cumulative=0; startTime=null; peakSpeed=0; peakG=0; samples=[]; graphSamples=[]; resetMarks();
    setStatus('arming — requesting GPS');
    if(watchId!==null) navigator.geolocation.clearWatch(watchId);
    watchId=navigator.geolocation.watchPosition(onPos, e=>{ setStatus('GPS error: '+e.message); }, { enableHighAccuracy:true, maximumAge:0, timeout:10000 });
  }

  function stop(){
    if(watchId){ navigator.geolocation.clearWatch(watchId); watchId=null; }
    running=false; armed=false; finished=false; setStatus('stopped');
  }

  function resetAll(){
    if(watchId){ navigator.geolocation.clearWatch(watchId); watchId=null; }
    armed=false; running=false; finished=false; startPos=null; lastPos=null; lastHeading=null;
    cumulative=0; startTime=null; peakSpeed=0; peakG=0; samples=[]; graphSamples=[];
    resetMarks(); resetUI(); setStatus('idle');
  }

  function saveRun(){
    if(!window._lastRun){ alert('Tidak ada run untuk disimpan'); return; }
    const last=JSON.parse(JSON.stringify(window._lastRun));
    const dynoHp=parseFloat(localStorage.getItem('dyno_hp'));
    if(dynoHp) last.dynoHP=dynoHp;
    history.unshift(last);
    localStorage.setItem('rb_history',JSON.stringify(history));
    renderHistory();
    alert('Run disimpan.');
  }

  function exportCSV(){
    if(history.length===0){ alert('No run history'); return; }
    let csv='Mode,D20,D100,D201,D402,Peak,Date\n';
    for(const h of history){
      csv+=`${h.mode||''},${h.d20||''},${h.d100||''},${h.d201||''},${h.d402||''},${h.peak||''},${new Date(h.date).toLocaleString()}\n`;
    }
    const blob=new Blob([csv],{type:'text/csv'}); const url=URL.createObjectURL(blob);
    const a=document.createElement('a'); a.href=url; a.download='racebox_history.csv'; a.click(); URL.revokeObjectURL(url);
  }

  // Estimate WHP
  function doEstimate(){
    const mass = parseFloat(massInput.value);
    const marker = parseInt(estMarker.value);
    if(isNaN(mass) || mass<=0){ alert('Masukkan massa kendaraan valid'); return; }
    if(isNaN(marker) || !window._lastRun){ alert('Pilih marker'); return; }
    const res = estimateWHP(mass, marker);
    if(!res){ alert('Data run tidak tersedia untuk marker ini'); return; }
    estimateResult.textContent = `WHP est: ${res.hp.toFixed(2)} HP, V: ${res.v.toFixed(1)} m/s, Time: ${res.t.toFixed(3)} s`;
  }

  // Event Listeners
  if(armBtn) armBtn.addEventListener('click',arm);
  if(stopBtn) stopBtn.addEventListener('click',stop);
  if(resetBtn) resetBtn.addEventListener('click',resetAll);
  if(saveBtn) saveBtn.addEventListener('click',saveRun);
  if(exportBtn) exportBtn.addEventListener('click',exportCSV);
  if(estimateBtn) estimateBtn.addEventListener('click',doEstimate);

  // Init
  resetUI(); renderHistory(); setStatus('idle');
})();
