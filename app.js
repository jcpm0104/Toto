/* =====================================================================
   PRECISION CALORIE PRO
   Motor completo: perfil, cálculos metabólicos, TDEE adaptativo,
   historial, estadísticas, PWA, IndexedDB, i18n, exportación.
   Un único archivo JS, sin dependencias externas.
   ===================================================================== */

'use strict';

/* ---------------------------------------------------------------------
   1. UTILIDADES GENERALES
--------------------------------------------------------------------- */
const $ = (sel, ctx=document) => ctx.querySelector(sel);
const $$ = (sel, ctx=document) => Array.from(ctx.querySelectorAll(sel));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2,8);
const clamp = (n,min,max) => Math.min(Math.max(n,min),max);
const round = (n,d=0) => { const f=Math.pow(10,d); return Math.round((n+Number.EPSILON)*f)/f; };
const todayISO = () => new Date().toISOString().slice(0,10);
const daysBetween = (a,b) => Math.round((new Date(b) - new Date(a)) / 86400000);
const fmt = (n,d=0) => {
  if (n===null || n===undefined || isNaN(n)) return '--';
  return Number(n).toLocaleString('es-ES',{minimumFractionDigits:d,maximumFractionDigits:d});
};
const lerp = (a,b,t) => a + (b-a)*t;

function toast(msg, type='info', ms=2600){
  const wrap = $('#toastWrap');
  const el = document.createElement('div');
  el.className='toast';
  const icons = {info:'ℹ️',success:'✅',error:'⚠️',warn:'⏳'};
  el.innerHTML = `<span>${icons[type]||''}</span><span>${msg}</span>`;
  wrap.appendChild(el);
  setTimeout(()=>{ el.style.transition='opacity .3s'; el.style.opacity='0'; setTimeout(()=>el.remove(),300); }, ms);
}

/* Unit conversions */
const Units = {
  kgToLb: kg => kg*2.2046226218,
  lbToKg: lb => lb/2.2046226218,
  cmToIn: cm => cm/2.54,
  inToCm: inch => inch*2.54,
};

/* ---------------------------------------------------------------------
   2. INTERNACIONALIZACIÓN (ES / EN)
--------------------------------------------------------------------- */
const I18N = {
  es:{
    appName:'Precision Calorie Pro', navDash:'Inicio', navProfile:'Perfil', navCalc:'Calc',
    navHist:'Historial', navStats:'Stats', navSettings:'Config',
    save:'Guardar', cancel:'Cancelar', delete:'Eliminar', edit:'Editar', close:'Cerrar',
    add:'Agregar', today:'Hoy', weight:'Peso', calories:'Calorías', protein:'Proteína',
    carbs:'Carbohidratos', fat:'Grasas', water:'Agua',
  },
  en:{
    appName:'Precision Calorie Pro', navDash:'Home', navProfile:'Profile', navCalc:'Calc',
    navHist:'History', navStats:'Stats', navSettings:'Settings',
    save:'Save', cancel:'Cancel', delete:'Delete', edit:'Edit', close:'Close',
    add:'Add', today:'Today', weight:'Weight', calories:'Calories', protein:'Protein',
    carbs:'Carbs', fat:'Fat', water:'Water',
  }
};
function t(key){
  const lang = State.settings.lang || 'es';
  return (I18N[lang] && I18N[lang][key]) || (I18N.es[key]) || key;
}
function applyI18nStatic(){
  $$('[data-i18n]').forEach(el=>{
    const k = el.getAttribute('data-i18n');
    el.textContent = t(k);
  });
}

/* ---------------------------------------------------------------------
   3. ESTADO GLOBAL EN MEMORIA
--------------------------------------------------------------------- */
const State = {
  profile: null,       // objeto perfil único
  logs: [],            // registros diarios (peso, calorías, macros, agua, notas, entrenamientos)
  achievements: {},     // logros desbloqueados {id: dateISO}
  settings: {
    theme:'dark', lang:'es', units:'metric', // metric | imperial
    reminderEnabled:false,
  },
  tdeeModel: null,      // modelo adaptativo TDEE calculado
  currentView:'dashboard',
};

/* ---------------------------------------------------------------------
   4. INDEXEDDB — CAPA DE PERSISTENCIA
--------------------------------------------------------------------- */
const DB_NAME = 'PrecisionCalorieProDB';
const DB_VERSION = 1;
let dbInstance = null;

function openDB(){
  return new Promise((resolve,reject)=>{
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e)=>{
      const db = e.target.result;
      if(!db.objectStoreNames.contains('profile')) db.createObjectStore('profile',{keyPath:'id'});
      if(!db.objectStoreNames.contains('logs')) {
        const store = db.createObjectStore('logs',{keyPath:'id'});
        store.createIndex('date','date',{unique:false});
      }
      if(!db.objectStoreNames.contains('settings')) db.createObjectStore('settings',{keyPath:'id'});
      if(!db.objectStoreNames.contains('achievements')) db.createObjectStore('achievements',{keyPath:'id'});
      if(!db.objectStoreNames.contains('meta')) db.createObjectStore('meta',{keyPath:'id'});
    };
    req.onsuccess = (e)=>{ dbInstance = e.target.result; resolve(dbInstance); };
    req.onerror = (e)=>reject(e);
  });
}

function dbPut(store, value){
  return new Promise((resolve,reject)=>{
    try{
      const tx = dbInstance.transaction(store,'readwrite');
      tx.objectStore(store).put(value);
      tx.oncomplete = ()=>resolve(true);
      tx.onerror = (e)=>reject(e);
    }catch(err){ reject(err); }
  });
}
function dbDelete(store, key){
  return new Promise((resolve,reject)=>{
    try{
      const tx = dbInstance.transaction(store,'readwrite');
      tx.objectStore(store).delete(key);
      tx.oncomplete = ()=>resolve(true);
      tx.onerror = (e)=>reject(e);
    }catch(err){ reject(err); }
  });
}
function dbGetAll(store){
  return new Promise((resolve,reject)=>{
    try{
      const tx = dbInstance.transaction(store,'readonly');
      const req = tx.objectStore(store).getAll();
      req.onsuccess = ()=>resolve(req.result||[]);
      req.onerror = (e)=>reject(e);
    }catch(err){ reject(err); }
  });
}
function dbClearAll(){
  return new Promise(async (resolve)=>{
    const stores=['profile','logs','settings','achievements','meta'];
    for(const s of stores){
      await new Promise(res=>{
        const tx = dbInstance.transaction(s,'readwrite');
        tx.objectStore(s).clear();
        tx.oncomplete = res;
      });
    }
    resolve(true);
  });
}

async function persistProfile(){ if(State.profile) await dbPut('profile', State.profile); }
async function persistSettings(){ await dbPut('settings', {id:'main', ...State.settings}); }
async function persistLog(log){ await dbPut('logs', log); }
async function persistAchievements(){ await dbPut('achievements', {id:'main', data:State.achievements}); }

async function loadAllFromDB(){
  const [profiles, logs, settingsArr, achArr] = await Promise.all([
    dbGetAll('profile'), dbGetAll('logs'), dbGetAll('settings'), dbGetAll('achievements')
  ]);
  State.profile = profiles[0] || null;
  State.logs = logs.sort((a,b)=> a.date < b.date ? 1 : -1);
  if(settingsArr[0]) Object.assign(State.settings, settingsArr[0]);
  if(achArr[0]) State.achievements = achArr[0].data || {};
}

/* =====================================================================
   5. MOTOR CIENTÍFICO DE CÁLCULO METABÓLICO
   ===================================================================== */
const MetabolicEngine = {

  bmrMifflin(weightKg, heightCm, age, sex){
    const base = 10*weightKg + 6.25*heightCm - 5*age;
    return sex==='male' ? base+5 : base-161;
  },

  bmrKatchMcArdle(weightKg, bodyFatPct){
    const lbm = weightKg * (1 - bodyFatPct/100);
    return 370 + 21.6*lbm;
  },

  bmrHarrisBenedict(weightKg, heightCm, age, sex){
    if(sex==='male') return 13.397*weightKg + 4.799*heightCm - 5.677*age + 88.362;
    return 9.247*weightKg + 3.098*heightCm - 4.330*age + 447.593;
  },

  computeBMR(profile){
    const {weightKg, heightCm, age, sex, bodyFatPct} = profile;
    const mifflin = this.bmrMifflin(weightKg, heightCm, age, sex);
    const harris = this.bmrHarrisBenedict(weightKg, heightCm, age, sex);
    let katch = null, primary = mifflin, primaryName='Mifflin-St Jeor';
    if(bodyFatPct && bodyFatPct>3 && bodyFatPct<60){
      katch = this.bmrKatchMcArdle(weightKg, bodyFatPct);
      primary = katch*0.65 + mifflin*0.35;
      primaryName='Katch-McArdle + Mifflin (ponderado)';
    }
    return { mifflin, harris, katch, primary, primaryName };
  },

  computeRMR(bmr){ return bmr*1.08; },

  bodyFatNavy({sex, heightCm, neckCm, waistCm, hipCm}){
    if(!heightCm || !neckCm || !waistCm) return null;
    const hCm = heightCm;
    if(sex==='male'){
      const val = 495/(1.0324 - 0.19077*Math.log10(waistCm-neckCm) + 0.15456*Math.log10(hCm)) - 450;
      return clamp(val,3,60);
    } else {
      if(!hipCm) return null;
      const val = 495/(1.29579 - 0.35004*Math.log10(waistCm+hipCm-neckCm) + 0.22100*Math.log10(hCm)) - 450;
      return clamp(val,3,60);
    }
  },

  ffmi(weightKg, heightCm, bodyFatPct){
    const lbm = weightKg*(1-bodyFatPct/100);
    const heightM = heightCm/100;
    const ffmiRaw = lbm/(heightM*heightM);
    const normalized = ffmiRaw + 6.1*(1.8-heightM);
    return {ffmiRaw:round(ffmiRaw,1), normalized:round(normalized,1)};
  },

  bmi(weightKg, heightCm){
    const h = heightCm/100;
    return weightKg/(h*h);
  },
  bmiCategory(bmi){
    if(bmi<18.5) return {label:'Bajo peso', color:'blue'};
    if(bmi<25) return {label:'Normal', color:'green'};
    if(bmi<30) return {label:'Sobrepeso', color:'orange'};
    return {label:'Obesidad', color:'red'};
  },

  idealWeightRange(heightCm){
    const h = heightCm/100;
    return { min: round(18.5*h*h,1), max: round(24.9*h*h,1) };
  },
  idealWeightDevine(heightCm, sex){
    const inches = Units.cmToIn(heightCm);
    const over5ft = Math.max(0, inches - 60);
    const base = sex==='male' ? 50 : 45.5;
    return round(base + 2.3*over5ft, 1);
  },

  waistToHeight(waistCm, heightCm){
    const r = waistCm/heightCm;
    let risk='Bajo';
    if(r>=0.6) risk='Muy alto';
    else if(r>=0.5) risk='Alto';
    else if(r>=0.4) risk='Moderado';
    return {ratio:round(r,2), risk};
  },

  activityMultiplier(profile){
    const base = {
      sedentary:1.2, light:1.375, moderate:1.55, active:1.725, veryActive:1.9
    };
    let mult = base[profile.activityLevel] || 1.375;

    const steps = profile.dailySteps || 0;
    if(steps>=15000) mult += 0.10;
    else if(steps>=12000) mult += 0.07;
    else if(steps>=10000) mult += 0.05;
    else if(steps>=7500) mult += 0.02;
    else if(steps<3000) mult -= 0.05;

    const sitHours = profile.sittingHours ?? 8;
    if(sitHours>=10) mult -= 0.04;
    else if(sitHours<=4) mult += 0.03;

    const sleep = profile.sleepHours ?? 7.5;
    if(sleep<6) mult -= 0.03;
    else if(sleep>=8) mult += 0.01;

    return clamp(mult, 1.1, 2.2);
  },

  METS:{
    walking:3.5, running_slow:8.3, running_fast:11.5, cycling_moderate:7.5, cycling_intense:10.0,
    swimming:8.0, hiit:9.0, weights_moderate:5.0, weights_intense:6.5, crossfit:8.5,
    yoga:2.8, sports_moderate:6.0, sports_intense:8.5, walking_incline:5.3, elliptical:5.5,
    rowing:7.0, boxing:9.5, dancing:5.5, hiking:6.0, pilates:3.0
  },
  caloriesFromExercise(metKey, minutes, weightKg){
    const met = this.METS[metKey] || 5;
    return round((met*3.5*weightKg/200)*minutes);
  },
  caloriesFromSteps(steps, weightKg){
    const kcalPerStep = 0.0005 * weightKg;
    return round(steps*kcalPerStep);
  },

  tef(calories, proteinRatio=0.3){
    return round(calories * (0.08 + proteinRatio*0.12));
  },

  computeTDEE(profile){
    const bmrData = this.computeBMR(profile);
    const bmr = bmrData.primary;
    const rmr = this.computeRMR(bmr);
    const actMult = this.activityMultiplier(profile);
    const tdeeBase = bmr*actMult;
    const tefEstimate = this.tef(tdeeBase);
    const neat = tdeeBase - bmr - tefEstimate*0.3;
    const eat = Math.max(0, (actMult-1.2)*bmr*0.6);
    return {
      bmr: round(bmr), rmr: round(rmr), tdee: round(tdeeBase),
      neat: round(Math.max(0,neat)), eat: round(eat), tef: tefEstimate,
      activityMultiplier: round(actMult,3), bmrBreakdown: bmrData
    };
  },

  computeMacros(profile, targetCalories){
    const w = profile.weightKg;
    const goal = profile.goal;
    let proteinPerKg;
    if(goal==='lose') proteinPerKg = 2.2;
    else if(goal==='gain') proteinPerKg = 1.8;
    else if(goal==='recomp') proteinPerKg = 2.4;
    else proteinPerKg = 1.8;

    let refWeight = w;
    if(profile.bodyFatPct){
      const lbm = w*(1-profile.bodyFatPct/100);
      refWeight = lerp(w, lbm, 0.4);
    }
    let proteinG = proteinPerKg*refWeight;
    let proteinKcal = proteinG*4;

    let fatPerKg = goal==='lose' ? 0.8 : 1.0;
    let fatG = fatPerKg*w;
    let fatKcal = fatG*9;

    let remaining = targetCalories - proteinKcal - fatKcal;
    if(remaining<0){ remaining = targetCalories*0.3; }
    let carbsG = remaining/4;

    const fiberG = round(targetCalories/1000*14);
    const waterMl = round(w*35 + (profile.dailySteps||0)*0.01*10);
    const sodiumMg = 2300;
    const potassiumMg = 3500;
    const magnesiumMg = profile.sex==='male' ? 420 : 320;

    return {
      protein:round(proteinG), fat:round(fatG), carbs:round(Math.max(0,carbsG)),
      fiber:fiberG, water:waterMl, sodium:sodiumMg, potassium:potassiumMg, magnesium:magnesiumMg,
      proteinKcal:round(proteinKcal), fatKcal:round(fatKcal), carbsKcal:round(Math.max(0,carbsG)*4)
    };
  },

  predictProgress(profile, tdee, targetCalories, targetDate){
    const dailyDelta = targetCalories - tdee;
    const weeklyDelta = dailyDelta*7;
    const weeklyWeightChangeKg = weeklyDelta/7700;
    let daysToGoal = null, weeksToGoal=null;
    if(profile.targetWeightKg && weeklyWeightChangeKg!==0){
      const totalChangeNeeded = profile.targetWeightKg - profile.weightKg;
      const weeksNeeded = totalChangeNeeded/weeklyWeightChangeKg;
      if(weeksNeeded>0){
        weeksToGoal = weeksNeeded;
        daysToGoal = Math.round(weeksNeeded*7);
      }
    }
    return {
      dailyDelta:round(dailyDelta), weeklyDelta:round(weeklyDelta),
      weeklyWeightChangeKg:round(weeklyWeightChangeKg,3),
      daysToGoal, weeksToGoal: weeksToGoal?round(weeksToGoal,1):null,
      estimatedDate: daysToGoal ? new Date(Date.now()+daysToGoal*86400000).toISOString().slice(0,10) : null
    };
  }
};

/* =====================================================================
   6. MOTOR ADAPTATIVO DE APRENDIZAJE (TDEE dinámico basado en datos reales)
   ===================================================================== */
const AdaptiveEngine = {
  minDaysForLearning: 7,

  getRecentLogsWithData(days=28){
    const cutoff = new Date(Date.now()-days*86400000).toISOString().slice(0,10);
    return State.logs.filter(l=> l.date>=cutoff && (l.weightKg || l.caloriesConsumed))
                      .sort((a,b)=> a.date<b.date?-1:1);
  },

  smoothWeights(logs){
    const withWeight = logs.filter(l=>l.weightKg);
    if(withWeight.length===0) return [];
    const alpha=0.25;
    let smoothed = [];
    let prev = withWeight[0].weightKg;
    withWeight.forEach((l,i)=>{
      const s = i===0 ? prev : alpha*l.weightKg + (1-alpha)*prev;
      smoothed.push({date:l.date, raw:l.weightKg, smoothed:round(s,2)});
      prev = s;
    });
    return smoothed;
  },

  computeAdaptiveTDEE(profile, formulaTDEE){
    const logs = this.getRecentLogsWithData(28);
    const withCals = logs.filter(l=>l.caloriesConsumed);
    const smoothedWeights = this.smoothWeights(logs);

    if(withCals.length < this.minDaysForLearning || smoothedWeights.length < this.minDaysForLearning){
      return {
        value: formulaTDEE, source:'formula', confidence:0.3,
        message:'Registra peso y calorías diariamente durante al menos 7 días para activar el aprendizaje adaptativo.'
      };
    }

    const first = smoothedWeights[0];
    const last = smoothedWeights[smoothedWeights.length-1];
    const daysSpan = Math.max(1, daysBetween(first.date, last.date));
    const weightChangeKg = last.smoothed - first.smoothed;

    const avgCalories = withCals.reduce((s,l)=>s+l.caloriesConsumed,0)/withCals.length;
    const impliedTDEE = avgCalories - (weightChangeKg*7700/daysSpan);

    if(!isFinite(impliedTDEE) || impliedTDEE<800 || impliedTDEE>6000){
      return { value: formulaTDEE, source:'formula', confidence:0.3, message:'Datos insuficientes o inconsistentes; usando fórmula.' };
    }

    const confidence = clamp(0.35 + (daysSpan/28)*0.5, 0.35, 0.85);
    const blended = formulaTDEE*(1-confidence) + impliedTDEE*confidence;

    return {
      value: round(blended), source:'adaptive', confidence:round(confidence,2),
      impliedTDEE:round(impliedTDEE), formulaTDEE:round(formulaTDEE),
      daysAnalyzed:daysSpan, weightChangeKg:round(weightChangeKg,2), avgCalories:round(avgCalories),
      message:`Modelo adaptativo activo con ${daysSpan} días de datos reales.`
    };
  },

  actualWeeklyRate(){
    const logs = this.getRecentLogsWithData(21);
    const sw = this.smoothWeights(logs);
    if(sw.length<4) return null;
    const first = sw[0], last = sw[sw.length-1];
    const days = Math.max(1,daysBetween(first.date,last.date));
    const changePerDay = (last.smoothed-first.smoothed)/days;
    return round(changePerDay*7,3);
  }
};

/* =====================================================================
   7. SISTEMA DE LOGROS / RACHAS / METAS
   ===================================================================== */
const Achievements = {
  DEFS:[
    {id:'first_log', name:'Primer registro', icon:'🎯', check: ()=> State.logs.length>=1},
    {id:'streak_3', name:'Racha de 3 días', icon:'🔥', check: ()=> Achievements.currentStreak()>=3},
    {id:'streak_7', name:'Racha de 7 días', icon:'⚡', check: ()=> Achievements.currentStreak()>=7},
    {id:'streak_30', name:'Racha de 30 días', icon:'🏆', check: ()=> Achievements.currentStreak()>=30},
    {id:'logs_10', name:'10 registros', icon:'📈', check: ()=> State.logs.length>=10},
    {id:'logs_50', name:'50 registros', icon:'💎', check: ()=> State.logs.length>=50},
    {id:'logs_100', name:'100 registros', icon:'👑', check: ()=> State.logs.length>=100},
    {id:'adaptive_on', name:'Motor adaptativo activo', icon:'🧠', check: ()=> State.tdeeModel && State.tdeeModel.source==='adaptive'},
    {id:'first_kg', name:'Primer kg de progreso', icon:'⚖️', check: ()=>{
        const rate = AdaptiveEngine.actualWeeklyRate();
        return rate!==null && Math.abs(rate)>=0.2;
    }},
    {id:'water_goal', name:'Meta de agua cumplida', icon:'💧', check: ()=>{
        const l = State.logs.find(l=>l.date===todayISO());
        return l && l.water && State.profile && l.water>=2000;
    }},
    {id:'profile_complete', name:'Perfil completo', icon:'✅', check: ()=> State.profile && State.profile.weightKg && State.profile.heightCm && State.profile.age && State.profile.bodyFatPct},
    {id:'trained_5', name:'5 entrenamientos', icon:'💪', check: ()=> State.logs.filter(l=>l.workouts&&l.workouts.length).length>=5},
  ],
  currentStreak(){
    if(State.logs.length===0) return 0;
    const dates = new Set(State.logs.map(l=>l.date));
    let streak=0;
    let d = new Date();
    for(let i=0;i<400;i++){
      const iso = d.toISOString().slice(0,10);
      if(dates.has(iso)){ streak++; d.setDate(d.getDate()-1); }
      else if(iso===todayISO()){ d.setDate(d.getDate()-1); continue; }
      else break;
    }
    return streak;
  },
  checkAll(){
    let newly=[];
    this.DEFS.forEach(def=>{
      if(!State.achievements[def.id] && def.check()){
        State.achievements[def.id] = todayISO();
        newly.push(def);
      }
    });
    if(newly.length){
      persistAchievements();
      newly.forEach(a=> toast(`Logro desbloqueado: ${a.icon} ${a.name}`,'success',3500));
    }
    return newly;
  }
};

/* =====================================================================
   8. MOTOR DE GRÁFICAS — CANVAS NATIVO (sin librerías externas)
   ===================================================================== */
const ChartEngine = {
  drawLineChart(canvas, series, opts={}){
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio||1;
    const cssW = canvas.clientWidth || 320;
    const cssH = opts.height || 180;
    canvas.width = cssW*dpr; canvas.height = cssH*dpr;
    canvas.style.height = cssH+'px';
    ctx.scale(dpr,dpr);
    ctx.clearRect(0,0,cssW,cssH);

    if(!series || series.length<2){
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.font='13px sans-serif';
      ctx.textAlign='center';
      ctx.fillText('Datos insuficientes para graficar', cssW/2, cssH/2);
      return;
    }
    const pad = {top:16,right:10,bottom:22,left:38};
    const w = cssW-pad.left-pad.right;
    const h = cssH-pad.top-pad.bottom;
    const values = series.map(p=>p.y);
    let min = Math.min(...values), max = Math.max(...values);
    if(min===max){ min-=1; max+=1; }
    const range = max-min;
    min -= range*0.1; max += range*0.1;

    const isDark = !document.documentElement.classList.contains('light');
    const gridColor = isDark? 'rgba(255,255,255,0.07)':'rgba(0,0,0,0.06)';
    const textColor = isDark? 'rgba(255,255,255,0.35)':'rgba(0,0,0,0.35)';

    // Grid horizontal
    ctx.strokeStyle = gridColor; ctx.lineWidth=1;
    const gridLines=4;
    for(let i=0;i<=gridLines;i++){
      const y = pad.top + (h/gridLines)*i;
      ctx.beginPath(); ctx.moveTo(pad.left,y); ctx.lineTo(pad.left+w,y); ctx.stroke();
      const val = max - (max-min)*(i/gridLines);
      ctx.fillStyle = textColor; ctx.font='10px sans-serif'; ctx.textAlign='right';
      ctx.fillText(round(val,1), pad.left-6, y+3);
    }

    const xForI = i => pad.left + (w/(series.length-1))*i;
    const yForV = v => pad.top + h - ((v-min)/(max-min))*h;

    // Área bajo la curva con gradiente
    const grad = ctx.createLinearGradient(0,pad.top,0,pad.top+h);
    grad.addColorStop(0, opts.color==='orange'?'rgba(255,159,77,.35)': opts.color==='blue'?'rgba(77,159,255,.35)':'rgba(61,220,151,.35)');
    grad.addColorStop(1, 'rgba(61,220,151,0)');
    ctx.beginPath();
    series.forEach((p,i)=>{
      const x=xForI(i), y=yForV(p.y);
      if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
    });
    ctx.lineTo(xForI(series.length-1), pad.top+h);
    ctx.lineTo(xForI(0), pad.top+h);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Línea principal
    ctx.beginPath();
    series.forEach((p,i)=>{
      const x=xForI(i), y=yForV(p.y);
      if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
    });
    ctx.strokeStyle = opts.color==='orange'?'#ff9f4d': opts.color==='blue'?'#4d9fff':'#3ddc97';
    ctx.lineWidth=2.4;
    ctx.lineJoin='round'; ctx.lineCap='round';
    ctx.stroke();

    // Puntos
    series.forEach((p,i)=>{
      const x=xForI(i), y=yForV(p.y);
      ctx.beginPath(); ctx.arc(x,y,2.6,0,Math.PI*2);
      ctx.fillStyle = opts.color==='orange'?'#ff9f4d': opts.color==='blue'?'#4d9fff':'#3ddc97';
      ctx.fill();
    });

    // Eje X: mostrar algunas fechas
    ctx.fillStyle=textColor; ctx.font='9.5px sans-serif'; ctx.textAlign='center';
    const step = Math.max(1, Math.floor(series.length/5));
    series.forEach((p,i)=>{
      if(i%step===0 || i===series.length-1){
        ctx.fillText(p.label||'', xForI(i), cssH-6);
      }
    });
  },

  drawBarChart(canvas, series, opts={}){
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio||1;
    const cssW = canvas.clientWidth||320;
    const cssH = opts.height||180;
    canvas.width=cssW*dpr; canvas.height=cssH*dpr;
    canvas.style.height=cssH+'px';
    ctx.scale(dpr,dpr);
    ctx.clearRect(0,0,cssW,cssH);
    if(!series||series.length===0){
      ctx.fillStyle='rgba(255,255,255,0.3)'; ctx.font='13px sans-serif'; ctx.textAlign='center';
      ctx.fillText('Sin datos', cssW/2, cssH/2);
      return;
    }
    const pad={top:14,right:10,bottom:22,left:34};
    const w=cssW-pad.left-pad.right, h=cssH-pad.top-pad.bottom;
    const values = series.map(p=>p.y);
    const max = Math.max(...values, opts.targetLine||0)*1.15 || 1;
    const isDark = !document.documentElement.classList.contains('light');
    const textColor = isDark?'rgba(255,255,255,0.35)':'rgba(0,0,0,0.35)';
    const barW = (w/series.length)*0.55;
    const gap = (w/series.length);

    if(opts.targetLine){
      const ty = pad.top + h - (opts.targetLine/max)*h;
      ctx.strokeStyle='rgba(255,203,71,.6)'; ctx.setLineDash([4,3]); ctx.lineWidth=1.5;
      ctx.beginPath(); ctx.moveTo(pad.left,ty); ctx.lineTo(pad.left+w,ty); ctx.stroke();
      ctx.setLineDash([]);
    }

    series.forEach((p,i)=>{
      const x = pad.left + gap*i + (gap-barW)/2;
      const barH = (p.y/max)*h;
      const y = pad.top+h-barH;
      const grad = ctx.createLinearGradient(0,y,0,pad.top+h);
      const c1 = opts.color==='orange'?'#ff9f4d':opts.color==='blue'?'#4d9fff':'#3ddc97';
      grad.addColorStop(0,c1); grad.addColorStop(1,'rgba(255,255,255,0.15)');
      ctx.fillStyle=grad;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x,y,barW,Math.max(2,barH),4) : ctx.rect(x,y,barW,Math.max(2,barH));
      ctx.fill();
    });

    ctx.fillStyle=textColor; ctx.font='9.5px sans-serif'; ctx.textAlign='center';
    const step = Math.max(1, Math.floor(series.length/6));
    series.forEach((p,i)=>{
      if(i%step===0 || i===series.length-1) ctx.fillText(p.label||'', pad.left+gap*i+gap/2, cssH-6);
    });
  }
};

/* =====================================================================
   9. HELPERS DE PERFIL / CONVERSIÓN DE UNIDADES PARA UI
   ===================================================================== */
function defaultProfile(){
  return {
    id:'main', name:'', age:30, sex:'male', heightCm:175,
    weightKg:75, targetWeightKg:70, targetDate:'',
    activityLevel:'moderate', jobType:'desk', sittingHours:8, sleepHours:7.5,
    dailySteps:6000, bodyFatPct:null, waistCm:null, neckCm:null, hipCm:null,
    goal:'lose', deficitPct:15, createdAt: todayISO()
  };
}
function ensureProfile(){
  if(!State.profile) State.profile = defaultProfile();
  return State.profile;
}
function displayWeight(kg){
  if(State.settings.units==='imperial') return `${fmt(Units.kgToLb(kg),1)} lb`;
  return `${fmt(kg,1)} kg`;
}
function displayHeight(cm){
  if(State.settings.units==='imperial') return `${fmt(Units.cmToIn(cm),1)} in`;
  return `${fmt(cm,0)} cm`;
}
function weightInputToKg(val){
  const n = parseFloat(val);
  if(isNaN(n)) return null;
  return State.settings.units==='imperial' ? Units.lbToKg(n) : n;
}
function heightInputToCm(val){
  const n = parseFloat(val);
  if(isNaN(n)) return null;
  return State.settings.units==='imperial' ? Units.inToCm(n) : n;
}
function kgToUnitVal(kg){ return State.settings.units==='imperial'? round(Units.kgToLb(kg),1) : round(kg,1); }
function cmToUnitVal(cm){ return State.settings.units==='imperial'? round(Units.cmToIn(cm),1) : round(cm,0); }
function unitLabelWeight(){ return State.settings.units==='imperial'?'lb':'kg'; }
function unitLabelHeight(){ return State.settings.units==='imperial'?'in':'cm'; }

function getTodayLog(){
  return State.logs.find(l=>l.date===todayISO());
}
function getOrCreateTodayLog(){
  let log = getTodayLog();
  if(!log){
    log = { id:uid(), date:todayISO(), weightKg:null, caloriesConsumed:null,
             protein:null, carbs:null, fat:null, water:null, notes:'', workouts:[], photos:[] };
    State.logs.unshift(log);
  }
  return log;
}

/* =====================================================================
   10. RENDER: DASHBOARD
   ===================================================================== */
function renderDashboard(){
  const el = $('#dashContent');
  if(!State.profile || !State.profile.weightKg || !State.profile.heightCm){
    el.innerHTML = `
      <div class="card empty-state">
        <div class="ic">👋</div>
        <h2 style="margin-bottom:6px;">¡Bienvenido a Precision Calorie Pro!</h2>
        <p class="muted small">Completa tu perfil para desbloquear tus cálculos personalizados de calorías y macronutrientes.</p>
        <button class="btn btn-primary" style="margin-top:14px;" onclick="navigateTo('profile')">Completar mi perfil</button>
      </div>`;
    return;
  }
  const p = State.profile;
  const tdeeData = MetabolicEngine.computeTDEE(p);
  const adaptive = AdaptiveEngine.computeAdaptiveTDEE(p, tdeeData.tdee);
  State.tdeeModel = adaptive;
  const effectiveTDEE = adaptive.value;

  const deficitPct = p.deficitPct||15;
  let targetCalories;
  if(p.goal==='lose') targetCalories = effectiveTDEE*(1-deficitPct/100);
  else if(p.goal==='gain') targetCalories = effectiveTDEE*(1+deficitPct/100);
  else targetCalories = effectiveTDEE;
  targetCalories = round(targetCalories);

  const macros = MetabolicEngine.computeMacros(p, targetCalories);
  const prediction = MetabolicEngine.predictProgress(p, effectiveTDEE, targetCalories, p.targetDate);

  const todayLog = getTodayLog() || {};
  const consumedCals = todayLog.caloriesConsumed || 0;
  const remaining = Math.max(0, targetCalories - consumedCals);
  const pct = clamp(consumedCals/targetCalories,0,1);
  const circumference = 2*Math.PI*64;
  const dashOffset = circumference*(1-pct);

  const streak = Achievements.currentStreak();
  const weeklyRate = AdaptiveEngine.actualWeeklyRate();
  const bmi = MetabolicEngine.bmi(p.weightKg, p.heightCm);
  const bmiCat = MetabolicEngine.bmiCategory(bmi);

  el.innerHTML = `
    <div class="card">
      <div class="card-row" style="margin-bottom:10px;">
        <h2 style="margin:0;">Hoy · ${new Date().toLocaleDateString('es-ES',{weekday:'long',day:'numeric',month:'long'})}</h2>
        ${streak>0?`<span class="badge badge-orange">🔥 ${streak} días</span>`:''}
      </div>
      <div class="ring-wrap">
        <svg width="150" height="150" viewBox="0 0 150 150">
          <circle class="ring-bg" cx="75" cy="75" r="64"></circle>
          <circle class="ring-fg" cx="75" cy="75" r="64" stroke="url(#g1)"
            stroke-dasharray="${circumference}" stroke-dashoffset="${dashOffset}"></circle>
          <defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#3ddc97"/><stop offset="100%" stop-color="#4d9fff"/>
          </linearGradient></defs>
        </svg>
        <div class="ring-center">
          <div class="n">${fmt(remaining)}</div>
          <div class="s">KCAL RESTANTES</div>
        </div>
      </div>
      <div class="grid grid-3" style="margin-top:16px;">
        <div class="mini-stat"><div class="v">${fmt(targetCalories)}</div><div class="l">Meta</div></div>
        <div class="mini-stat"><div class="v">${fmt(consumedCals)}</div><div class="l">Consumido</div></div>
        <div class="mini-stat"><div class="v">${fmt(effectiveTDEE)}</div><div class="l">TDEE</div></div>
      </div>
      <button class="btn btn-primary" style="margin-top:14px;" onclick="openLogSheet()">+ Registrar hoy</button>
    </div>

    <div class="card">
      <h2>Macronutrientes de hoy</h2>
      ${renderMacroRow('Proteína', todayLog.protein||0, macros.protein, '#3ddc97')}
      ${renderMacroRow('Carbohidratos', todayLog.carbs||0, macros.carbs, '#4d9fff')}
      ${renderMacroRow('Grasas', todayLog.fat||0, macros.fat, '#ff9f4d')}
      ${renderMacroRow('Agua (ml)', todayLog.water||0, macros.water, '#ffcb47')}
    </div>

    <div class="card">
      <div class="card-row"><h2 style="margin:0;">Motor adaptativo</h2>
        <span class="badge ${adaptive.source==='adaptive'?'badge-green':'badge-blue'}">${adaptive.source==='adaptive'?'Aprendiendo':'Fórmula'}</span>
      </div>
      <p class="small muted" style="margin:0 0 10px;">${adaptive.message}</p>
      ${adaptive.source==='adaptive' ? `
        <div class="grid grid-2">
          <div class="mini-stat"><div class="v">${fmt(adaptive.impliedTDEE)}</div><div class="l">TDEE real implícito</div></div>
          <div class="mini-stat"><div class="v">${fmt(adaptive.confidence*100)}%</div><div class="l">Confianza</div></div>
        </div>` : ''
      }
      ${weeklyRate!==null ? `<p class="small" style="margin-top:10px;">Ritmo real reciente: <b>${weeklyRate>0?'+':''}${fmt(weeklyRate,2)} kg/semana</b></p>`:''}
    </div>

    <div class="card">
      <h2>Predicción hacia tu objetivo</h2>
      <div class="grid grid-2">
        <div class="mini-stat"><div class="v">${prediction.weeklyWeightChangeKg>0?'+':''}${fmt(prediction.weeklyWeightChangeKg,2)} kg</div><div class="l">Por semana</div></div>
        <div class="mini-stat"><div class="v">${prediction.estimatedDate?new Date(prediction.estimatedDate).toLocaleDateString('es-ES',{day:'numeric',month:'short'}):'--'}</div><div class="l">Fecha estimada</div></div>
      </div>
    </div>

    <div class="card">
      <div class="card-row"><h2 style="margin:0;">Resumen corporal</h2><span class="badge badge-${bmiCat.color}">${bmiCat.label}</span></div>
      <div class="grid grid-3">
        <div class="mini-stat"><div class="v">${displayWeight(p.weightKg)}</div><div class="l">Peso</div></div>
        <div class="mini-stat"><div class="v">${fmt(bmi,1)}</div><div class="l">IMC</div></div>
        <div class="mini-stat"><div class="v">${p.bodyFatPct?fmt(p.bodyFatPct,1)+'%':'--'}</div><div class="l">% Grasa</div></div>
      </div>
    </div>
  `;
}
function renderMacroRow(label, current, target, color){
  const pct = target? clamp((current/target)*100,0,100):0;
  return `<div class="macro-row">
    <div class="top"><span>${label}</span><b>${fmt(current)} / ${fmt(target)}</b></div>
    <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${color};"></div></div>
  </div>`;
}

/* =====================================================================
   11. RENDER: PERFIL
   ===================================================================== */
function renderProfile(){
  const p = ensureProfile();
  const el = $('#profileContent');
  const uW = unitLabelWeight(), uH = unitLabelHeight();
  el.innerHTML = `
    <div class="card">
      <h2>Datos personales</h2>
      <div class="field">
        <label>Nombre</label>
        <input type="text" id="pf_name" value="${p.name||''}" placeholder="Tu nombre">
      </div>
      <div class="grid grid-2">
        <div class="field">
          <label>Edad</label>
          <input type="number" id="pf_age" value="${p.age||''}" min="14" max="100">
        </div>
        <div class="field">
          <label>Sexo</label>
          <select id="pf_sex">
            <option value="male" ${p.sex==='male'?'selected':''}>Masculino</option>
            <option value="female" ${p.sex==='female'?'selected':''}>Femenino</option>
          </select>
        </div>
      </div>
      <div class="grid grid-2">
        <div class="field">
          <label>Altura (${uH})</label>
          <input type="number" step="0.1" id="pf_height" value="${p.heightCm?cmToUnitVal(p.heightCm):''}">
        </div>
        <div class="field">
          <label>Peso actual (${uW})</label>
          <input type="number" step="0.1" id="pf_weight" value="${p.weightKg?kgToUnitVal(p.weightKg):''}">
        </div>
      </div>
    </div>

    <div class="card">
      <h2>Objetivo</h2>
      <div class="chip-group" id="pf_goal_chips">
        ${goalChip('lose','Perder grasa',p.goal)}
        ${goalChip('maintain','Mantener',p.goal)}
        ${goalChip('gain','Ganar músculo',p.goal)}
        ${goalChip('recomp','Recomposición',p.goal)}
      </div>
      <div class="grid grid-2" style="margin-top:14px;">
        <div class="field">
          <label>Peso objetivo (${uW})</label>
          <input type="number" step="0.1" id="pf_targetWeight" value="${p.targetWeightKg?kgToUnitVal(p.targetWeightKg):''}">
        </div>
        <div class="field">
          <label>Fecha objetivo</label>
          <input type="date" id="pf_targetDate" value="${p.targetDate||''}">
        </div>
      </div>
      <div class="field">
        <label>% Déficit / Superávit <span class="tooltip-ic" title="Porcentaje sobre tu TDEE">?</span></label>
        <div class="chip-group">
          ${[5,10,15,20,25,30].map(d=>`<div class="chip ${p.deficitPct===d?'active':''}" data-deficit="${d}">${d}%</div>`).join('')}
          <div class="chip ${![5,10,15,20,25,30].includes(p.deficitPct)?'active':''}" data-deficit="custom">Personalizado</div>
        </div>
        <input type="number" id="pf_deficitCustom" placeholder="Personalizado %" value="${![5,10,15,20,25,30].includes(p.deficitPct)?p.deficitPct:''}" style="margin-top:10px;display:${![5,10,15,20,25,30].includes(p.deficitPct)?'block':'none'};">
      </div>
    </div>

    <div class="card">
      <h2>Actividad y estilo de vida</h2>
      <div class="field">
        <label>Nivel de actividad</label>
        <select id="pf_activity">
          <option value="sedentary" ${p.activityLevel==='sedentary'?'selected':''}>Sedentario (poco o nada de ejercicio)</option>
          <option value="light" ${p.activityLevel==='light'?'selected':''}>Ligero (1-3 días/semana)</option>
          <option value="moderate" ${p.activityLevel==='moderate'?'selected':''}>Moderado (3-5 días/semana)</option>
          <option value="active" ${p.activityLevel==='active'?'selected':''}>Activo (6-7 días/semana)</option>
          <option value="veryActive" ${p.activityLevel==='veryActive'?'selected':''}>Muy activo (2x al día / trabajo físico)</option>
        </select>
      </div>
      <div class="grid grid-2">
        <div class="field">
          <label>Tipo de trabajo</label>
          <select id="pf_jobType">
            <option value="desk" ${p.jobType==='desk'?'selected':''}>Escritorio</option>
            <option value="mixed" ${p.jobType==='mixed'?'selected':''}>Mixto</option>
            <option value="physical" ${p.jobType==='physical'?'selected':''}>Físico</option>
          </select>
        </div>
        <div class="field">
          <label>Horas sentado/día</label>
          <input type="number" id="pf_sitting" value="${p.sittingHours}">
        </div>
      </div>
      <div class="grid grid-2">
        <div class="field">
          <label>Horas de sueño</label>
          <input type="number" step="0.5" id="pf_sleep" value="${p.sleepHours}">
        </div>
        <div class="field">
          <label>Pasos diarios promedio</label>
          <input type="number" step="100" id="pf_steps" value="${p.dailySteps}">
        </div>
      </div>
    </div>

    <div class="card">
      <h2>Composición corporal <span class="tooltip-ic" title="Opcional pero mejora mucho la precisión">?</span></h2>
      <div class="field">
        <label>% Grasa corporal (si lo conoces)</label>
        <input type="number" step="0.1" id="pf_bf" value="${p.bodyFatPct||''}" placeholder="Déjalo vacío para estimarlo">
      </div>
      <p class="small muted">O calcúlalo automáticamente con tus medidas:</p>
      <div class="grid grid-3">
        <div class="field"><label>Cuello (cm)</label><input type="number" step="0.1" id="pf_neck" value="${p.neckCm||''}"></div>
        <div class="field"><label>Cintura (cm)</label><input type="number" step="0.1" id="pf_waist" value="${p.waistCm||''}"></div>
        <div class="field"><label>Cadera (cm)</label><input type="number" step="0.1" id="pf_hip" value="${p.hipCm||''}"></div>
      </div>
      <button class="btn btn-sm" onclick="estimateBodyFat()">Estimar % grasa con medidas</button>
    </div>

    <button class="btn btn-primary" onclick="saveProfile()">💾 Guardar perfil</button>
  `;

  $$('#pf_goal_chips .chip').forEach(c=>{
    c.onclick = ()=>{ $$('#pf_goal_chips .chip').forEach(x=>x.classList.remove('active')); c.classList.add('active'); };
  });
  $$('[data-deficit]').forEach(c=>{
    c.onclick = ()=>{
      $$('[data-deficit]').forEach(x=>x.classList.remove('active'));
      c.classList.add('active');
      const customInput = $('#pf_deficitCustom');
      customInput.style.display = c.dataset.deficit==='custom' ? 'block':'none';
    };
  });
}
function goalChip(val,label,current){
  return `<div class="chip ${current===val?'active':''}" data-goal="${val}">${label}</div>`;
}
function estimateBodyFat(){
  const p = State.profile;
  const heightCm = heightInputToCm($('#pf_height').value) || p.heightCm;
  const neck = parseFloat($('#pf_neck').value);
  const waist = parseFloat($('#pf_waist').value);
  const hip = parseFloat($('#pf_hip').value);
  const sex = $('#pf_sex').value;
  const bf = MetabolicEngine.bodyFatNavy({sex, heightCm, neckCm:neck, waistCm:waist, hipCm:hip});
  if(bf){
    $('#pf_bf').value = round(bf,1);
    toast(`% grasa estimado: ${round(bf,1)}%`,'success');
  } else {
    toast('Completa cuello y cintura (y cadera si eres mujer)','error');
  }
}
async function saveProfile(){
  const p = ensureProfile();
  p.name = $('#pf_name').value.trim();
  p.age = parseInt($('#pf_age').value)||p.age;
  p.sex = $('#pf_sex').value;
  const h = heightInputToCm($('#pf_height').value); if(h) p.heightCm = h;
  const w = weightInputToKg($('#pf_weight').value); if(w) p.weightKg = w;

  const goalChipActive = $('#pf_goal_chips .chip.active');
  if(goalChipActive) p.goal = goalChipActive.dataset.goal;

  const tw = weightInputToKg($('#pf_targetWeight').value); if(tw) p.targetWeightKg = tw;
  p.targetDate = $('#pf_targetDate').value;

  const deficitChip = $('[data-deficit].active');
  if(deficitChip){
    if(deficitChip.dataset.deficit==='custom'){
      p.deficitPct = clamp(parseFloat($('#pf_deficitCustom').value)||15, 0, 50);
    } else {
      p.deficitPct = parseInt(deficitChip.dataset.deficit);
    }
  }

  p.activityLevel = $('#pf_activity').value;
  p.jobType = $('#pf_jobType').value;
  p.sittingHours = parseFloat($('#pf_sitting').value)||p.sittingHours;
  p.sleepHours = parseFloat($('#pf_sleep').value)||p.sleepHours;
  p.dailySteps = parseInt($('#pf_steps').value)||p.dailySteps;

  const bf = parseFloat($('#pf_bf').value);
  p.bodyFatPct = isNaN(bf)? null : bf;
  const neck = parseFloat($('#pf_neck').value); p.neckCm = isNaN(neck)?null:neck;
  const waist = parseFloat($('#pf_waist').value); p.waistCm = isNaN(waist)?null:waist;
  const hip = parseFloat($('#pf_hip').value); p.hipCm = isNaN(hip)?null:hip;

  await persistProfile();
  toast('Perfil guardado correctamente','success');
  Achievements.checkAll();
  renderDashboard();
  navigateTo('dashboard');
}

/* =====================================================================
   12. SHEET: REGISTRO DIARIO RÁPIDO
   ===================================================================== */
function openLogSheet(){
  const log = getOrCreateTodayLog();
  const uW = unitLabelWeight();
  const content = `
    <div class="sheet-handle"></div>
    <div class="sheet-title">Registro de hoy <button class="icon-btn" onclick="closeSheet()">✕</button></div>
    <div class="field">
      <label>Peso (${uW})</label>
      <input type="number" step="0.1" id="log_weight" value="${log.weightKg?kgToUnitVal(log.weightKg):''}">
    </div>
    <div class="grid grid-2">
      <div class="field"><label>Calorías consumidas</label><input type="number" id="log_cals" value="${log.caloriesConsumed||''}"></div>
      <div class="field"><label>Agua (ml)</label><input type="number" step="50" id="log_water" value="${log.water||''}"></div>
    </div>
    <div class="grid grid-3">
      <div class="field"><label>Proteína (g)</label><input type="number" id="log_protein" value="${log.protein||''}"></div>
      <div class="field"><label>Carbs (g)</label><input type="number" id="log_carbs" value="${log.carbs||''}"></div>
      <div class="field"><label>Grasas (g)</label><input type="number" id="log_fat" value="${log.fat||''}"></div>
    </div>
    <div class="field">
      <label>Notas</label>
      <textarea id="log_notes" rows="2" placeholder="¿Cómo te sentiste hoy?">${log.notes||''}</textarea>
    </div>
    <div class="field">
      <label>Entrenamiento (opcional)</label>
      <div class="grid grid-2">
        <select id="log_workout_type">
          <option value="">Ninguno</option>
          ${Object.keys(MetabolicEngine.METS).map(k=>`<option value="${k}">${k.replace(/_/g,' ')}</option>`).join('')}
        </select>
        <input type="number" id="log_workout_min" placeholder="Minutos">
      </div>
    </div>
    <button class="btn btn-primary" onclick="saveLogSheet()">💾 Guardar registro</button>
  `;
  $('#sheetContent').innerHTML = content;
  $('#overlay').classList.add('active');
}
function closeSheet(){ $('#overlay').classList.remove('active'); }
async function saveLogSheet(){
  const log = getOrCreateTodayLog();
  const w = weightInputToKg($('#log_weight').value);
  if(w) log.weightKg = w;
  const cals = parseFloat($('#log_cals').value); if(!isNaN(cals)) log.caloriesConsumed = cals;
  const water = parseFloat($('#log_water').value); if(!isNaN(water)) log.water = water;
  const protein = parseFloat($('#log_protein').value); if(!isNaN(protein)) log.protein = protein;
  const carbs = parseFloat($('#log_carbs').value); if(!isNaN(carbs)) log.carbs = carbs;
  const fat = parseFloat($('#log_fat').value); if(!isNaN(fat)) log.fat = fat;
  log.notes = $('#log_notes').value;

  const wType = $('#log_workout_type').value;
  const wMin = parseFloat($('#log_workout_min').value);
  if(wType && wMin){
    const kcal = MetabolicEngine.caloriesFromExercise(wType, wMin, State.profile.weightKg);
    log.workouts = log.workouts||[];
    log.workouts.push({type:wType, minutes:wMin, kcal});
  }

  await persistLog(log);
  closeSheet();
  toast('Registro guardado','success');
  Achievements.checkAll();
  if(State.currentView==='dashboard') renderDashboard();
  if(State.currentView==='history') renderHistory();
  if(State.currentView==='stats') renderStats();
}

/* =====================================================================
   13. RENDER: CALCULADORA (herramientas extra)
   ===================================================================== */
let calcActiveTab = 'bmi';
function renderCalculator(){
  const el = $('#calcContent');
  const tabs = [
    {id:'bmi', label:'IMC'}, {id:'ffmi', label:'FFMI'}, {id:'ideal', label:'Peso ideal'},
    {id:'bf', label:'% Grasa'}, {id:'whtr', label:'Cintura/Altura'}, {id:'protein', label:'Proteína'},
    {id:'water', label:'Agua'}, {id:'exercise', label:'Ejercicio'}, {id:'steps', label:'Pasos'},
    {id:'deficit', label:'Déficit semanal'}, {id:'maint', label:'Mantenimiento'}
  ];
  el.innerHTML = `
    <div class="tabs-h">${tabs.map(tb=>`<div class="tab-h ${calcActiveTab===tb.id?'active':''}" data-calctab="${tb.id}">${tb.label}</div>`).join('')}</div>
    <div id="calcToolBody"></div>
  `;
  $$('[data-calctab]').forEach(t=> t.onclick = ()=>{ calcActiveTab=t.dataset.calctab; renderCalculator(); });
  renderCalcTool(calcActiveTab);
}

function calcCard(title, bodyHtml){
  return `<div class="card"><h2>${title}</h2>${bodyHtml}</div>`;
}

function renderCalcTool(tab){
  const body = $('#calcToolBody');
  const p = State.profile || defaultProfile();
  const uW = unitLabelWeight(), uH = unitLabelHeight();

  const tools = {
    bmi: ()=> calcCard('Índice de Masa Corporal', `
      <div class="grid grid-2">
        <div class="field"><label>Peso (${uW})</label><input type="number" step="0.1" id="c_w" value="${p.weightKg?kgToUnitVal(p.weightKg):''}"></div>
        <div class="field"><label>Altura (${uH})</label><input type="number" step="0.1" id="c_h" value="${p.heightCm?cmToUnitVal(p.heightCm):''}"></div>
      </div>
      <button class="btn btn-primary" onclick="calcRun('bmi')">Calcular</button>
      <div id="c_result" style="margin-top:14px;"></div>
    `),
    ffmi: ()=> calcCard('Fat-Free Mass Index', `
      <div class="grid grid-3">
        <div class="field"><label>Peso (${uW})</label><input type="number" step="0.1" id="c_w" value="${p.weightKg?kgToUnitVal(p.weightKg):''}"></div>
        <div class="field"><label>Altura (${uH})</label><input type="number" step="0.1" id="c_h" value="${p.heightCm?cmToUnitVal(p.heightCm):''}"></div>
        <div class="field"><label>% Grasa</label><input type="number" step="0.1" id="c_bf" value="${p.bodyFatPct||''}"></div>
      </div>
      <button class="btn btn-primary" onclick="calcRun('ffmi')">Calcular</button>
      <div id="c_result" style="margin-top:14px;"></div>
      <p class="small muted">FFMI normalizado &gt;25 es excepcional (posible techo natural).</p>
    `),
    ideal: ()=> calcCard('Peso ideal', `
      <div class="grid grid-2">
        <div class="field"><label>Altura (${uH})</label><input type="number" step="0.1" id="c_h" value="${p.heightCm?cmToUnitVal(p.heightCm):''}"></div>
        <div class="field"><label>Sexo</label><select id="c_sex"><option value="male" ${p.sex==='male'?'selected':''}>Masculino</option><option value="female" ${p.sex==='female'?'selected':''}>Femenino</option></select></div>
      </div>
      <button class="btn btn-primary" onclick="calcRun('ideal')">Calcular</button>
      <div id="c_result" style="margin-top:14px;"></div>
    `),
    bf: ()=> calcCard('% Grasa corporal (método Marina)', `
      <div class="grid grid-3">
        <div class="field"><label>Cuello (cm)</label><input type="number" step="0.1" id="c_neck" value="${p.neckCm||''}"></div>
        <div class="field"><label>Cintura (cm)</label><input type="number" step="0.1" id="c_waist" value="${p.waistCm||''}"></div>
        <div class="field"><label>Cadera (cm)</label><input type="number" step="0.1" id="c_hip" value="${p.hipCm||''}"></div>
      </div>
      <div class="grid grid-2">
        <div class="field"><label>Altura (cm)</label><input type="number" step="0.1" id="c_h" value="${p.heightCm||''}"></div>
        <div class="field"><label>Sexo</label><select id="c_sex"><option value="male" ${p.sex==='male'?'selected':''}>Masculino</option><option value="female" ${p.sex==='female'?'selected':''}>Femenino</option></select></div>
      </div>
      <button class="btn btn-primary" onclick="calcRun('bf')">Calcular</button>
      <div id="c_result" style="margin-top:14px;"></div>
    `),
    whtr: ()=> calcCard('Relación cintura/altura', `
      <div class="grid grid-2">
        <div class="field"><label>Cintura (cm)</label><input type="number" step="0.1" id="c_waist" value="${p.waistCm||''}"></div>
        <div class="field"><label>Altura (cm)</label><input type="number" step="0.1" id="c_h" value="${p.heightCm||''}"></div>
      </div>
      <button class="btn btn-primary" onclick="calcRun('whtr')">Calcular</button>
      <div id="c_result" style="margin-top:14px;"></div>
    `),
    protein: ()=> calcCard('Proteína por kilogramo', `
      <div class="grid grid-2">
        <div class="field"><label>Peso (${uW})</label><input type="number" step="0.1" id="c_w" value="${p.weightKg?kgToUnitVal(p.weightKg):''}"></div>
        <div class="field"><label>Objetivo</label><select id="c_goal">
          <option value="lose">Perder grasa</option><option value="maintain">Mantener</option>
          <option value="gain">Ganar músculo</option><option value="recomp">Recomposición</option>
        </select></div>
      </div>
      <button class="btn btn-primary" onclick="calcRun('protein')">Calcular</button>
      <div id="c_result" style="margin-top:14px;"></div>
    `),
    water: ()=> calcCard('Agua diaria recomendada', `
      <div class="grid grid-2">
        <div class="field"><label>Peso (${uW})</label><input type="number" step="0.1" id="c_w" value="${p.weightKg?kgToUnitVal(p.weightKg):''}"></div>
        <div class="field"><label>Pasos diarios</label><input type="number" id="c_steps" value="${p.dailySteps||6000}"></div>
      </div>
      <button class="btn btn-primary" onclick="calcRun('water')">Calcular</button>
      <div id="c_result" style="margin-top:14px;"></div>
    `),
    exercise: ()=> calcCard('Calorías por ejercicio', `
      <div class="grid grid-2">
        <div class="field"><label>Actividad</label><select id="c_met">
          ${Object.keys(MetabolicEngine.METS).map(k=>`<option value="${k}">${k.replace(/_/g,' ')}</option>`).join('')}
        </select></div>
        <div class="field"><label>Minutos</label><input type="number" id="c_min" value="30"></div>
      </div>
      <button class="btn btn-primary" onclick="calcRun('exercise')">Calcular</button>
      <div id="c_result" style="margin-top:14px;"></div>
    `),
    steps: ()=> calcCard('Calorías por pasos', `
      <div class="field"><label>Pasos</label><input type="number" id="c_steps" value="8000"></div>
      <button class="btn btn-primary" onclick="calcRun('steps')">Calcular</button>
      <div id="c_result" style="margin-top:14px;"></div>
    `),
    deficit: ()=> calcCard('Déficit semanal proyectado', `
      <div class="grid grid-2">
        <div class="field"><label>TDEE estimado</label><input type="number" id="c_tdee" value="${State.tdeeModel?State.tdeeModel.value:2200}"></div>
        <div class="field"><label>% Déficit</label><input type="number" id="c_pct" value="${p.deficitPct||15}"></div>
      </div>
      <button class="btn btn-primary" onclick="calcRun('deficit')">Calcular</button>
      <div id="c_result" style="margin-top:14px;"></div>
    `),
    maint: ()=> calcCard('Calorías de mantenimiento', `
      <p class="small muted">Calculado desde tu perfil actual con Mifflin-St Jeor / Katch-McArdle.</p>
      <button class="btn btn-primary" onclick="calcRun('maint')">Calcular con mi perfil</button>
      <div id="c_result" style="margin-top:14px;"></div>
    `),
  };
  body.innerHTML = (tools[tab]||tools.bmi)();
}

function calcResultBox(rows){
  return `<div class="card" style="background:var(--bg-1);">${rows.map(r=>`
    <div class="card-row" style="padding:6px 0;"><span class="muted small">${r[0]}</span><b>${r[1]}</b></div>
  `).join('')}</div>`;
}

function calcRun(tab){
  const g = id => document.getElementById(id);
  let html='';
  try{
    if(tab==='bmi'){
      const w = weightInputToKg(g('c_w').value), h = heightInputToCm(g('c_h').value);
      const bmi = MetabolicEngine.bmi(w,h); const cat = MetabolicEngine.bmiCategory(bmi);
      html = calcResultBox([['IMC', fmt(bmi,1)],['Categoría', cat.label]]);
    } else if(tab==='ffmi'){
      const w = weightInputToKg(g('c_w').value), h = heightInputToCm(g('c_h').value), bf=parseFloat(g('c_bf').value);
      const r = MetabolicEngine.ffmi(w,h,bf);
      html = calcResultBox([['FFMI', r.ffmiRaw],['FFMI normalizado', r.normalized]]);
    } else if(tab==='ideal'){
      const h = heightInputToCm(g('c_h').value), sex=g('c_sex').value;
      const range = MetabolicEngine.idealWeightRange(h);
      const devine = MetabolicEngine.idealWeightDevine(h, sex);
      html = calcResultBox([['Rango saludable (IMC)', `${range.min} - ${range.max} kg`],['Fórmula Devine', `${devine} kg`]]);
    } else if(tab==='bf'){
      const neck=parseFloat(g('c_neck').value), waist=parseFloat(g('c_waist').value), hip=parseFloat(g('c_hip').value);
      const h=parseFloat(g('c_h').value), sex=g('c_sex').value;
      const bf = MetabolicEngine.bodyFatNavy({sex,heightCm:h,neckCm:neck,waistCm:waist,hipCm:hip});
      html = bf? calcResultBox([['% Grasa estimado', fmt(bf,1)+'%']]) : calcResultBox([['Error','Faltan datos requeridos']]);
    } else if(tab==='whtr'){
      const waist=parseFloat(g('c_waist').value), h=parseFloat(g('c_h').value);
      const r = MetabolicEngine.waistToHeight(waist,h);
      html = calcResultBox([['Ratio', r.ratio],['Riesgo cardiometabólico', r.risk]]);
    } else if(tab==='protein'){
      const w = weightInputToKg(g('c_w').value), goal=g('c_goal').value;
      const perKg = {lose:2.2,maintain:1.8,gain:1.8,recomp:2.4}[goal];
      html = calcResultBox([['Proteína recomendada', `${round(perKg*w)} g/día`],['Por kg', `${perKg} g/kg`]]);
    } else if(tab==='water'){
      const w = weightInputToKg(g('c_w').value), steps=parseFloat(g('c_steps').value)||0;
      const ml = round(w*35 + steps*0.01*10);
      html = calcResultBox([['Agua recomendada', `${ml} ml`],['Equivalente', `${round(ml/250)} vasos (250ml)`]]);
    } else if(tab==='exercise'){
      const met=g('c_met').value, min=parseFloat(g('c_min').value);
      const w = State.profile.weightKg||75;
      const kcal = MetabolicEngine.caloriesFromExercise(met,min,w);
      html = calcResultBox([['Calorías quemadas', `${kcal} kcal`]]);
    } else if(tab==='steps'){
      const steps = parseFloat(g('c_steps').value);
      const w = State.profile.weightKg||75;
      const kcal = MetabolicEngine.caloriesFromSteps(steps,w);
      html = calcResultBox([['Calorías quemadas', `${kcal} kcal`]]);
    } else if(tab==='deficit'){
      const tdee=parseFloat(g('c_tdee').value), pct=parseFloat(g('c_pct').value);
      const daily = tdee*pct/100;
      const weekly = daily*7;
      html = calcResultBox([['Déficit diario', `${round(daily)} kcal`],['Déficit semanal', `${round(weekly)} kcal`],['Pérdida grasa/semana (aprox.)', `${round(weekly/7700,2)} kg`]]);
    } else if(tab==='maint'){
      const p = State.profile;
      const tdee = MetabolicEngine.computeTDEE(p);
      html = calcResultBox([['BMR', `${tdee.bmr} kcal`],['TDEE (mantenimiento)', `${tdee.tdee} kcal`],['NEAT', `${tdee.neat} kcal`],['EAT', `${tdee.eat} kcal`],['TEF', `${tdee.tef} kcal`]]);
    }
  }catch(e){ html = calcResultBox([['Error','Verifica los datos ingresados']]); }
  $('#c_result').innerHTML = html;
}

/* =====================================================================
   14. RENDER: HISTORIAL
   ===================================================================== */
function renderHistory(){
  const el = $('#historyContent');
  if(State.logs.length===0){
    el.innerHTML = `<div class="card empty-state"><div class="ic">📅</div><p>Aún no tienes registros. Toca el botón + para agregar tu primer día.</p></div>`;
    return;
  }
  const rows = State.logs.map(l=>{
    const workoutsTxt = (l.workouts||[]).map(w=>`${w.type.replace(/_/g,' ')} ${w.minutes}min`).join(', ');
    return `<tr>
      <td>${new Date(l.date+'T00:00').toLocaleDateString('es-ES',{day:'numeric',month:'short'})}</td>
      <td>${l.weightKg?displayWeight(l.weightKg):'--'}</td>
      <td>${l.caloriesConsumed?fmt(l.caloriesConsumed):'--'}</td>
      <td>${l.water?fmt(l.water):'--'}</td>
      <td class="small muted">${workoutsTxt||'--'}</td>
      <td><button class="icon-btn" style="width:30px;height:30px;font-size:13px;" onclick="deleteLog('${l.id}')">🗑️</button></td>
    </tr>`;
  }).join('');
  el.innerHTML = `
    <div class="card">
      <div class="card-row"><h2 style="margin:0;">Historial completo</h2><span class="badge badge-blue">${State.logs.length} registros</span></div>
      <div style="overflow-x:auto;">
      <table class="hist-table">
        <thead><tr><th>Fecha</th><th>Peso</th><th>Kcal</th><th>Agua</th><th>Entreno</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      </div>
    </div>
    <div class="card">
      <h2>Exportar datos</h2>
      <div class="btn-row">
        <button class="btn" onclick="exportJSON()">JSON</button>
        <button class="btn" onclick="exportCSV()">CSV</button>
        <button class="btn" onclick="exportExcel()">Excel</button>
        <button class="btn" onclick="exportPDF()">PDF</button>
      </div>
    </div>
  `;
}
async function deleteLog(id){
  if(!confirm('¿Eliminar este registro?')) return;
  await dbDelete('logs', id);
  State.logs = State.logs.filter(l=>l.id!==id);
  toast('Registro eliminado','info');
  renderHistory();
}

/* =====================================================================
   15. RENDER: ESTADÍSTICAS
   ===================================================================== */
let statsRange = 30;
function renderStats(){
  const el = $('#statsContent');
  if(State.logs.length<2){
    el.innerHTML = `<div class="card empty-state"><div class="ic">📊</div><p>Necesitas al menos 2 registros para ver estadísticas y gráficas.</p></div>`;
    return;
  }
  el.innerHTML = `
    <div class="card">
      <div class="card-row" style="margin-bottom:10px;"><h2 style="margin:0;">Peso corporal</h2>
        <div class="seg" style="width:auto;">
          ${[7,30,90].map(d=>`<button class="${statsRange===d?'active':''}" data-range="${d}">${d}d</button>`).join('')}
        </div>
      </div>
      <canvas class="chart-canvas" id="chartWeight"></canvas>
    </div>
    <div class="card">
      <h2>Calorías consumidas vs meta</h2>
      <canvas class="chart-canvas" id="chartCalories"></canvas>
    </div>
    <div class="card">
      <h2>Macronutrientes</h2>
      <canvas class="chart-canvas" id="chartProtein"></canvas>
    </div>
    <div class="card">
      <h2>Agua diaria</h2>
      <canvas class="chart-canvas" id="chartWater"></canvas>
    </div>
    <div class="card">
      <h2>Logros</h2>
      <div class="achv-grid">
        ${Achievements.DEFS.map(a=>`
          <div class="achv ${State.achievements[a.id]?'unlocked':''}">
            <div>${a.icon}</div><div class="n">${a.name}</div>
          </div>`).join('')}
      </div>
    </div>
  `;
  $$('[data-range]').forEach(b=> b.onclick=()=>{ statsRange=parseInt(b.dataset.range); renderStats(); });
  drawAllCharts();
}
function logsForRange(days){
  const cutoff = new Date(Date.now()-days*86400000).toISOString().slice(0,10);
  return State.logs.filter(l=>l.date>=cutoff).sort((a,b)=> a.date<b.date?-1:1);
}
function drawAllCharts(){
  const logs = logsForRange(statsRange);
  const wSeries = logs.filter(l=>l.weightKg).map(l=>({x:0,y: State.settings.units==='imperial'?Units.kgToLb(l.weightKg):l.weightKg, label:shortDate(l.date)}));
  const cCanvas = $('#chartWeight');
  if(cCanvas) ChartEngine.drawLineChart(cCanvas, wSeries, {color:'green'});

  const calSeries = logs.filter(l=>l.caloriesConsumed).map(l=>({x:0,y:l.caloriesConsumed, label:shortDate(l.date)}));
  const target = State.tdeeModel ? (State.profile.goal==='lose'? State.tdeeModel.value*(1-(State.profile.deficitPct||15)/100) : State.tdeeModel.value) : null;
  const calCanvas = $('#chartCalories');
  if(calCanvas) ChartEngine.drawBarChart(calCanvas, calSeries, {color:'blue', targetLine: target});

  const proSeries = logs.filter(l=>l.protein).map(l=>({x:0,y:l.protein, label:shortDate(l.date)}));
  const proCanvas = $('#chartProtein');
  if(proCanvas) ChartEngine.drawLineChart(proCanvas, proSeries, {color:'orange'});

  const waterSeries = logs.filter(l=>l.water).map(l=>({x:0,y:l.water, label:shortDate(l.date)}));
  const waterCanvas = $('#chartWater');
  if(waterCanvas) ChartEngine.drawBarChart(waterCanvas, waterSeries, {color:'blue'});
}
function shortDate(iso){
  return new Date(iso+'T00:00').toLocaleDateString('es-ES',{day:'numeric',month:'short'});
}

/* =====================================================================
   16. RENDER: CONFIGURACIÓN
   ===================================================================== */
function renderSettings(){
  const el = $('#settingsContent');
  el.innerHTML = `
    <div class="card">
      <h2>Apariencia</h2>
      <div class="card-row" style="margin-bottom:12px;">
        <span>Modo oscuro</span>
        <label class="switch"><input type="checkbox" id="st_theme" ${State.settings.theme==='dark'?'checked':''}><span class="track"><span class="thumb"></span></span></label>
      </div>
      <div class="field">
        <label>Idioma</label>
        <select id="st_lang">
          <option value="es" ${State.settings.lang==='es'?'selected':''}>Español</option>
          <option value="en" ${State.settings.lang==='en'?'selected':''}>English</option>
        </select>
      </div>
      <div class="field">
        <label>Sistema de unidades</label>
        <select id="st_units">
          <option value="metric" ${State.settings.units==='metric'?'selected':''}>Métrico (kg, cm)</option>
          <option value="imperial" ${State.settings.units==='imperial'?'selected':''}>Imperial (lb, in)</option>
        </select>
      </div>
      <button class="btn btn-primary" onclick="saveSettings()">Guardar configuración</button>
    </div>

    <div class="card">
      <h2>Notificaciones</h2>
      <div class="card-row">
        <span>Recordatorio diario</span>
        <label class="switch"><input type="checkbox" id="st_reminder" ${State.settings.reminderEnabled?'checked':''}><span class="track"><span class="thumb"></span></span></label>
      </div>
      <p class="small muted" style="margin-top:8px;">Requiere permiso de notificaciones del navegador.</p>
    </div>

    <div class="card">
      <h2>Copia de seguridad</h2>
      <div class="btn-row">
        <button class="btn" onclick="exportJSON()">Exportar todo (JSON)</button>
      </div>
      <div class="field" style="margin-top:14px;">
        <label>Importar backup (JSON)</label>
        <input type="file" id="importFile" accept=".json">
      </div>
      <button class="btn" onclick="importJSON()">Importar</button>
    </div>

    <div class="card">
      <h2>Acerca de</h2>
      <p class="small muted">Precision Calorie Pro — calculadora de precisión offline con motor de aprendizaje adaptativo. Todos tus datos se almacenan localmente en tu dispositivo (IndexedDB); nada se envía a servidores externos.</p>
    </div>

    <div class="card">
      <h2 style="color:var(--danger);">Zona de peligro</h2>
      <button class="btn btn-danger" onclick="resetAllData()">Borrar todos los datos</button>
    </div>
  `;
  $('#st_theme').onchange = (e)=>{
    document.documentElement.classList.toggle('light', !e.target.checked);
    $('#btnTheme').textContent = e.target.checked ? '🌙':'☀️';
  };
}
async function saveSettings(){
  State.settings.theme = $('#st_theme').checked ? 'dark':'light';
  State.settings.lang = $('#st_lang').value;
  State.settings.units = $('#st_units').value;
  State.settings.reminderEnabled = $('#st_reminder').checked;
  document.documentElement.classList.toggle('light', State.settings.theme==='light');
  applyI18nStatic();
  await persistSettings();
  toast('Configuración guardada','success');
  if(State.settings.reminderEnabled && 'Notification' in window){
    Notification.requestPermission();
  }
  renderCurrentView();
}
async function resetAllData(){
  if(!confirm('Esto eliminará TODOS tus datos permanentemente. ¿Continuar?')) return;
  await dbClearAll();
  State.profile=null; State.logs=[]; State.achievements={};
  toast('Todos los datos han sido eliminados','info');
  navigateTo('dashboard');
  renderDashboard();
}

/* =====================================================================
   17. EXPORTACIÓN: JSON / CSV / EXCEL(CSV) / PDF(print)
   ===================================================================== */
function downloadBlob(content, filename, mime){
  const blob = new Blob([content], {type:mime});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href=url; a.download=filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 2000);
}
function exportJSON(){
  const data = { profile:State.profile, logs:State.logs, achievements:State.achievements, settings:State.settings, exportedAt:new Date().toISOString() };
  downloadBlob(JSON.stringify(data,null,2), `precision-calorie-pro-backup-${todayISO()}.json`, 'application/json');
  toast('Backup JSON descargado','success');
}
function exportCSV(){
  const header = ['fecha','peso_kg','calorias','proteina','carbohidratos','grasas','agua_ml','notas'];
  const rows = State.logs.map(l=>[l.date,l.weightKg||'',l.caloriesConsumed||'',l.protein||'',l.carbs||'',l.fat||'',l.water||'', (l.notes||'').replace(/,/g,';')]);
  const csv = [header.join(','), ...rows.map(r=>r.join(','))].join('\n');
  downloadBlob(csv, `precision-calorie-pro-${todayISO()}.csv`, 'text/csv');
  toast('CSV descargado','success');
}
function exportExcel(){
  // Excel abre CSV con BOM correctamente como hoja de cálculo sin dependencias externas
  const header = ['Fecha','Peso (kg)','Calorías','Proteína (g)','Carbohidratos (g)','Grasas (g)','Agua (ml)','Notas'];
  const rows = State.logs.map(l=>[l.date,l.weightKg||'',l.caloriesConsumed||'',l.protein||'',l.carbs||'',l.fat||'',l.water||'', (l.notes||'').replace(/,/g,';')]);
  const csv = '\uFEFF'+[header.join(','), ...rows.map(r=>r.join(','))].join('\n');
  downloadBlob(csv, `precision-calorie-pro-${todayISO()}.xls`, 'application/vnd.ms-excel');
  toast('Archivo Excel descargado','success');
}
function exportPDF(){
  const p = State.profile||{};
  const win = window.open('', '_blank');
  const rows = State.logs.map(l=>`<tr><td>${l.date}</td><td>${l.weightKg||''}</td><td>${l.caloriesConsumed||''}</td><td>${l.protein||''}</td><td>${l.carbs||''}</td><td>${l.fat||''}</td><td>${l.water||''}</td></tr>`).join('');
  win.document.write(`
    <html><head><title>Precision Calorie Pro - Reporte</title>
    <style>body{font-family:sans-serif;padding:30px;} h1{margin-bottom:0;} table{width:100%;border-collapse:collapse;margin-top:20px;} td,th{border:1px solid #ccc;padding:6px;font-size:12px;text-align:left;}</style>
    </head><body>
    <h1>Precision Calorie Pro</h1>
    <p>Reporte generado el ${new Date().toLocaleDateString()}</p>
    <p><b>Perfil:</b> ${p.name||'--'} · ${p.age||'--'} años · ${p.sex||'--'} · ${p.weightKg||'--'} kg · ${p.heightCm||'--'} cm</p>
    <table><thead><tr><th>Fecha</th><th>Peso</th><th>Kcal</th><th>Proteína</th><th>Carbs</th><th>Grasas</th><th>Agua</th></tr></thead>
    <tbody>${rows}</tbody></table>
    </body></html>
  `);
  win.document.close();
  setTimeout(()=>win.print(), 400);
}
function importJSON(){
  const fileInput = $('#importFile');
  const file = fileInput.files[0];
  if(!file){ toast('Selecciona un archivo JSON','error'); return; }
  const reader = new FileReader();
  reader.onload = async (e)=>{
    try{
      const data = JSON.parse(e.target.result);
      if(data.profile) { State.profile = data.profile; await persistProfile(); }
      if(data.logs) { State.logs = data.logs; for(const l of data.logs) await persistLog(l); }
      if(data.achievements) { State.achievements = data.achievements; await persistAchievements(); }
      if(data.settings) { Object.assign(State.settings, data.settings); await persistSettings(); }
      toast('Backup importado correctamente','success');
      navigateTo('dashboard'); renderDashboard();
    }catch(err){ toast('Archivo inválido','error'); }
  };
  reader.readAsText(file);
}

/* =====================================================================
   18. ROUTER
   ===================================================================== */
const RENDERERS = {
  dashboard: renderDashboard, profile: renderProfile, calculator: renderCalculator,
  history: renderHistory, stats: renderStats, settings: renderSettings
};
function navigateTo(viewName){
  State.currentView = viewName;
  $$('.view').forEach(v=>v.classList.remove('active'));
  $(`#view-${viewName}`).classList.add('active');
  $$('.nav-btn').forEach(b=>b.classList.toggle('active', b.dataset.view===viewName));
  renderCurrentView();
  window.scrollTo({top:0, behavior:'smooth'});
}
function renderCurrentView(){
  const fn = RENDERERS[State.currentView];
  if(fn) fn();
}

/* =====================================================================
   19. ONBOARDING INICIAL
   ===================================================================== */
const ONB_STEPS = [
  {emoji:'🎯', title:'Bienvenido a Precision Calorie Pro', text:'La calculadora de déficit calórico más precisa, con un motor que aprende de tus datos reales.'},
  {emoji:'🧠', title:'Aprendizaje adaptativo', text:'Registra tu peso y calorías cada día. Después de una semana, la app ajustará automáticamente tu gasto calórico real, superando cualquier fórmula estática.'},
  {emoji:'🔒', title:'100% privado y offline', text:'Todos tus datos se guardan solo en tu dispositivo. Nunca se envían a internet.'},
  {emoji:'🚀', title:'Empecemos', text:'Completa tu perfil para desbloquear tus cálculos personalizados.'},
];
let onbIndex=0;
function showOnboarding(){
  const ov = $('#onboarding');
  ov.style.display='flex';
  renderOnbStep();
}
function renderOnbStep(){
  const ov = $('#onboarding');
  const s = ONB_STEPS[onbIndex];
  ov.innerHTML = `
    <div class="onb-step active">
      <div class="onb-emoji">${s.emoji}</div>
      <h2 style="margin-bottom:10px;">${s.title}</h2>
      <p class="muted">${s.text}</p>
      <div class="onb-dots">${ONB_STEPS.map((_,i)=>`<span class="${i===onbIndex?'active':''}"></span>`).join('')}</div>
      <button class="btn btn-primary" id="onbNext">${onbIndex===ONB_STEPS.length-1?'Comenzar':'Siguiente'}</button>
    </div>
  `;
  $('#onbNext').onclick = ()=>{
    if(onbIndex<ONB_STEPS.length-1){ onbIndex++; renderOnbStep(); }
    else{
      localStorage.setItem('pcp_onboarded','1');
      $('#onboarding').style.display='none';
      navigateTo('profile');
    }
  };
}

/* =====================================================================
   20. INICIALIZACIÓN DE LA APP
   ===================================================================== */
async function initApp(){
  try{
    await openDB();
    await loadAllFromDB();
  }catch(e){
    console.error('Error inicializando IndexedDB', e);
    toast('Error cargando la base de datos local','error');
  }

  // Tema
  if(State.settings.theme==='light') document.documentElement.classList.add('light');
  $('#btnTheme').textContent = State.settings.theme==='dark' ? '🌙' : '☀️';
  $('#btnLang').textContent = (State.settings.lang||'es').toUpperCase();
  applyI18nStatic();

  // Nav listeners
  $$('.nav-btn').forEach(b=> b.onclick = ()=> navigateTo(b.dataset.view));
  $('#fabAdd').onclick = openLogSheet;
  $('#overlay').onclick = (e)=>{ if(e.target.id==='overlay') closeSheet(); };
  $('#btnTheme').onclick = async ()=>{
    State.settings.theme = State.settings.theme==='dark' ? 'light' : 'dark';
    document.documentElement.classList.toggle('light', State.settings.theme==='light');
    $('#btnTheme').textContent = State.settings.theme==='dark' ? '🌙' : '☀️';
    await persistSettings();
  };
  $('#btnLang').onclick = async ()=>{
    State.settings.lang = State.settings.lang==='es' ? 'en' : 'es';
    $('#btnLang').textContent = State.settings.lang.toUpperCase();
    applyI18nStatic();
    await persistSettings();
    renderCurrentView();
  };

  $('#loader').style.display='none';
  $('#app').style.display='block';

  navigateTo('dashboard');
  Achievements.checkAll();

  // Onboarding solo la primera vez
  if(!localStorage.getItem('pcp_onboarded')){
    showOnboarding();
  }

  // Autoguardado periódico de logs del día (por si el usuario edita en dashboard)
  setInterval(()=>{ if(State.profile) persistProfile(); }, 30000);

  registerServiceWorker();
}

function registerServiceWorker(){
  if('serviceWorker' in navigator){
    window.addEventListener('load', ()=>{
      navigator.serviceWorker.register('sw.js').then(reg=>{
        reg.addEventListener('updatefound', ()=>{
          const newWorker = reg.installing;
          newWorker.addEventListener('statechange', ()=>{
            if(newWorker.state==='installed' && navigator.serviceWorker.controller){
              toast('Nueva versión disponible. Recarga la app.','info',4000);
            }
          });
        });
      }).catch(err=> console.warn('SW registration failed', err));
    });
  }
}

document.addEventListener('DOMContentLoaded', initApp);
