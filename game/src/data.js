// Skyward Courier II — data: aircraft, maps, modes, levels, achievements, i18n.
// Everything is procedural; no external assets, no network.

export function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const TAU = Math.PI * 2;
export function angNorm(a) { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; }

// speed m/s max, lift factor, stall m/s, cargo kg, fuel burn /s at full, wind resist 0..1,
// agility, hull, water = can land on water, unlock = total stars needed
export const PLANES = [
  { id:'trainer', zh:'云雀教练机', en:'Skylark Trainer', kind:'prop', speed:62, lift:1.05, stall:17, cargo:120, burn:0.55, wind:0.45, agility:1.0, hull:100, water:false, unlock:0,
    descZh:'稳定宽容，新手的第一双翅膀。', descEn:'Forgiving and stable — your first wings.',
    skins:[['#e8eef4','#2a6aa8','#ffb35c'],['#f4e8d8','#c0392b','#2c3e50'],['#dff2e2','#1e8449','#f1c40f']] },
  { id:'biplane', zh:'红爵双翼机', en:'Red Baron Biplane', kind:'biplane', speed:58, lift:1.25, stall:14, cargo:80, burn:0.6, wind:0.35, agility:1.25, hull:90, water:false, unlock:3,
    descZh:'升力惊人，特技试炼的宠儿。', descEn:'Huge lift, beloved of stunt trials.',
    skins:[['#c0392b','#f5e6c8','#2c3e50'],['#f39c12','#2c3e50','#ecf0f1'],['#6c3483','#f5e6c8','#f1c40f']] },
  { id:'seaplane', zh:'白鹭水上飞机', en:'Egret Seaplane', kind:'float', speed:66, lift:1.0, stall:18, cargo:220, burn:0.7, wind:0.55, agility:0.85, hull:110, water:true, unlock:6,
    descZh:'浮筒在身，湖海皆是跑道。', descEn:'Floats fitted — every lake is a runway.',
    skins:[['#fdfefe','#148f77','#f39c12'],['#d6eaf8','#1a5276','#e74c3c'],['#fef9e7','#b7950b','#148f77']] },
  { id:'jet', zh:'银梭喷气机', en:'Silver Shuttle Jet', kind:'jet', speed:118, lift:0.8, stall:30, cargo:150, burn:1.5, wind:0.8, agility:0.9, hull:95, water:false, unlock:12,
    descZh:'快如离弦，竞速榜的常客。', descEn:'Blisteringly fast, a racing regular.',
    skins:[['#d5d8dc','#2e4053','#e74c3c'],['#2e4053','#aed6f1','#f39c12'],['#f8f9f9','#7d3c98','#2e4053']] },
  { id:'glider', zh:'长风滑翔机', en:'Longwind Glider', kind:'glider', speed:48, lift:1.45, stall:11, cargo:40, burn:0.12, wind:0.3, agility:1.1, hull:70, water:false, unlock:9,
    descZh:'借上升气流，几乎不烧油。', descEn:'Rides thermals, sips almost no fuel.',
    skins:[['#fdfefe','#e67e22','#2e86c1'],['#eaf2f8','#2e86c1','#e67e22'],['#fef5e7','#b03a2e','#148f77']] },
  { id:'cargo', zh:'驼峰货运机', en:'Hump Cargo Hauler', kind:'cargo', speed:70, lift:0.95, stall:21, cargo:900, burn:1.1, wind:0.7, agility:0.6, hull:160, water:false, unlock:15,
    descZh:'能装能扛，救援空投的主力。', descEn:'Hauls heavy, shrugs off hits.',
    skins:[['#5d6d7e','#f39c12','#ecf0f1'],['#4d5656','#e67e22','#f9e79f'],['#6e5100','#f5b041','#2c3e50']] },
  { id:'stunt', zh:'蜂鸟特技机', en:'Hummingbird Stunt', kind:'stunt', speed:82, lift:1.1, stall:16, cargo:60, burn:0.95, wind:0.5, agility:1.6, hull:85, water:false, unlock:18,
    descZh:'翻滚如蜂鸟，连击不断。', descEn:'Rolls like a hummingbird, combos forever.',
    skins:[['#f1c40f','#c0392b','#2c3e50'],['#8e44ad','#f1c40f','#fdfefe'],['#17a589','#fdfefe','#e74c3c']] },
  { id:'night', zh:'夜枭夜航机', en:'Night Owl', kind:'prop', speed:74, lift:1.0, stall:19, cargo:260, burn:0.8, wind:0.65, agility:0.95, hull:115, water:false, unlock:24,
    descZh:'夜视涂装，港湾夜航专用。', descEn:'Night-vision livery for harbour runs.',
    skins:[['#1b2631','#5dade2','#f7dc6f'],['#2c3e50','#af7ac5','#fdfefe'],['#17202a','#48c9b0','#f39c12']] },
  { id:'fire', zh:'火凤灭火机', en:'Fire Phoenix', kind:'float', speed:72, lift:1.02, stall:19, cargo:700, burn:1.0, wind:0.6, agility:0.75, hull:140, water:true, unlock:30,
    descZh:'水箱满载，火山岛的守护者。', descEn:'Water tanks full, guardian of the volcano.',
    skins:[['#e74c3c','#f39c12','#fdfefe'],['#f39c12','#c0392b','#2c3e50'],['#fdfefe','#e74c3c','#f1c40f']] },
  { id:'polar', zh:'极光探险机', en:'Aurora Explorer', kind:'ski', speed:68, lift:1.0, stall:18, cargo:480, burn:0.85, wind:0.9, agility:0.8, hull:150, water:false, unlock:36,
    descZh:'雪橇起落架，极地冰原无惧。', descEn:'Ski gear, fearless on the ice cap.',
    skins:[['#eaf2f8','#e67e22','#2e86c1'],['#d5f5e3','#148f77','#f39c12'],['#fdedec','#b03a2e','#2e86c1']] },
];

// terrain: amp height, sea level share, palette, weather, day 0..1 (0 night, .5 dawn, 1 noon)
export const MAPS = [
  { id:'isles', zh:'晨曦群岛', en:'Dawn Archipelago', seed:1103, amp:95, sea:0.52, day:0.55, weather:'clear', wind:3,
    sky:['#2e5a8a','#7fb2dd','#f7c98b'], seaCol:'#1d6f8e', land:['#3e7d4e','#69a85e','#c9b37e'], descZh:'金色晨光洒在群岛与云海之间。', descEn:'Golden dawn over isles and cloud-sea.' },
  { id:'canyon', zh:'峡谷走廊', en:'Canyon Corridor', seed:2207, amp:210, sea:0.18, day:0.95, weather:'crosswind', wind:7,
    sky:['#3a7bd5','#9fd0f2','#fdebd0'], seaCol:'#2e86ab', land:['#a05a2c','#c47b3a','#e0aa6e'], descZh:'红岩峡谷，侧风穿堂。', descEn:'Red-rock canyon, crosswinds howl.' },
  { id:'snow', zh:'雪山隘口', en:'Snowpeak Pass', seed:3313, amp:300, sea:0.12, day:0.8, weather:'snow', wind:6,
    sky:['#5b84b8','#b8d4ee','#ffffff'], seaCol:'#7fb3c8', land:['#5d7a8a','#9db8c6','#ffffff'], descZh:'雪线之上，隘口一线天。', descEn:'Above the snowline, one narrow pass.' },
  { id:'desert', zh:'沙漠绿洲', en:'Desert Oasis', seed:4421, amp:70, sea:0.1, day:1.0, weather:'thermal', wind:4,
    sky:['#2f7fd0','#a8dcf5','#ffe9c4'], seaCol:'#2fa8a0', land:['#d9a75a','#eac078','#f4dc9e'], descZh:'热浪上升气流托举双翼。', descEn:'Thermals lift your wings over dunes.' },
  { id:'harbor', zh:'夜幕港湾', en:'Nightfall Harbour', seed:5531, amp:80, sea:0.6, day:0.08, weather:'fog', wind:3,
    sky:['#0a1430','#1c2f55','#3d4a73'], seaCol:'#123a5c', land:['#1e3a34','#2c5244','#7a6a4a'], descZh:'灯塔与港湾灯火，雾里寻环。', descEn:'Lighthouse and harbour lights in fog.' },
  { id:'storm', zh:'风暴云海', en:'Storm Cloudsea', seed:6643, amp:120, sea:0.45, day:0.35, weather:'storm', wind:12,
    sky:['#26324a','#4a5a78','#8a97ad'], seaCol:'#274b63', land:['#33503e','#4a6b52','#8a8a6a'], descZh:'雷暴乱流，能见度骤降。', descEn:'Thunder, turbulence, low visibility.' },
  { id:'volcano', zh:'火山熔岩岛', en:'Volcano Isle', seed:7757, amp:260, sea:0.55, day:0.6, weather:'turbulence', wind:8,
    sky:['#4a3a5e','#a86a7a','#ffb37a'], seaCol:'#1d5f7a', land:['#3a3230','#5e4a3a','#c65a2e'], descZh:'熔岩河与火山灰，热气翻腾。', descEn:'Lava rivers and rising ash.' },
  { id:'aurora', zh:'极光冰原', en:'Aurora Icecap', seed:8861, amp:60, sea:0.35, day:0.05, weather:'snow', wind:5,
    sky:['#061224','#10294a','#1d4a5e'], seaCol:'#9fd4e8', land:['#b8d8ea','#dceef8','#ffffff'], descZh:'极光之下，冰面即跑道。', descEn:'Under the aurora, ice is your runway.', ice:true },
];

export const MODES = [
  { id:'route', zh:'航线任务', en:'Courier Route', icon:'🧭', descZh:'穿环送货，抵达终点跑道降落。', descEn:'Thread rings, deliver, land at the strip.' },
  { id:'race', zh:'竞速', en:'Checkpoint Race', icon:'🏁', descZh:'检查点计时，与最佳幽灵竞速。', descEn:'Checkpoint timing vs your best ghost.' },
  { id:'free', zh:'自由飞行', en:'Free Flight', icon:'🕊', descZh:'探索收集星标与地标打卡。', descEn:'Explore, collect stars, visit landmarks.' },
  { id:'stunt', zh:'特技挑战', en:'Stunt Challenge', icon:'🎪', descZh:'翻滚俯冲低空掠过，连击计分。', descEn:'Rolls, dives, low passes — combo score.' },
  { id:'daily', zh:'每日航线', en:'Daily Route', icon:'📅', descZh:'日期种子生成，全球同图同环。', descEn:'Date-seeded route, same for everyone.' },
  { id:'rescue', zh:'救援任务', en:'Rescue Mission', icon:'🛟', descZh:'限时抵达求救点，精准空投。', descEn:'Reach the SOS, drop supplies precisely.' },
];

// 48 route levels (8 maps x 6) + 12 stunt trials + 8 rescue levels, generated deterministically.
export function routeLevel(mapIdx, n) {
  const rng = mulberry(MAPS[mapIdx].seed * 97 + n * 131);
  return {
    map: mapIdx, n, rings: 5 + n + Math.floor(rng() * 3),
    ringR: 26 - n * 2.2, windMul: 0.7 + n * 0.28, fuel: 100 - n * 6,
    par: 95 + n * 38, seed: MAPS[mapIdx].seed * 1000 + n * 77 + 13,
    nameZh: `${MAPS[mapIdx].zh} · 航线 ${n + 1}`, nameEn: `${MAPS[mapIdx].en} · Route ${n + 1}`,
  };
}
export function stuntTrial(n) {
  return { n, map: n % 8, target: 1200 + n * 450, time: 75 + n * 5, seed: 9000 + n * 331,
    nameZh: `特技试炼 ${n + 1}`, nameEn: `Stunt Trial ${n + 1}` };
}
export function rescueLevel(n) {
  return { n, map: n % 8, drops: 1 + (n % 3), time: 150 - n * 6, seed: 7000 + n * 271,
    nameZh: `救援行动 ${n + 1}`, nameEn: `Rescue Op ${n + 1}` };
}

const ACH_DEFS = [
  ['first_flight','🛫','首飞','First Flight','完成任意一次飞行','Complete any flight'],
  ['first_ring','⭕','穿环新手','Ring Rookie','穿过第一个光环','Thread your first ring'],
  ['rings_50','🎯','穿环好手','Ring Adept','累计穿环 50','Thread 50 rings total'],
  ['rings_200','🏹','穿环大师','Ring Master','累计穿环 200','Thread 200 rings total'],
  ['land_1','🛬','平稳落地','Smooth Landing','完成一次降落','Land once'],
  ['land_20','🧑‍✈️','老机长','Old Captain','累计降落 20 次','Land 20 times'],
  ['soft_land','🪶','羽毛触地','Feather Touch','垂直速度 <1m/s 降落','Land under 1 m/s sink'],
  ['water_land','🌊','水面芭蕾','Water Ballet','在水面成功降落','Land on water'],
  ['ice_land','🧊','冰上起舞','Ice Dancer','在冰面成功降落','Land on ice'],
  ['stall_rec','😱','失速生还','Stall Survivor','失速后恢复平飞','Recover from a stall'],
  ['loop','🔄','筋斗云','Loop-de-loop','完成一次筋斗','Complete a loop'],
  ['roll','🌀','横滚','Barrel Roll','完成一次横滚','Complete a barrel roll'],
  ['combo5','🔥','五连击','Five Combo','特技连击达到 5','Reach a 5x stunt combo'],
  ['combo10','💥','十连击','Ten Combo','特技连击达到 10','Reach a 10x stunt combo'],
  ['low_pass','🦅','贴地飞行','Deck Scraper','离地 8m 内高速掠过','Fast pass under 8 m AGL'],
  ['bridge','🌉','钻桥洞','Bridge Threader','低空穿过吊桥下方','Fly under a bridge'],
  ['speed_100','🚀','破百','Century','空速超过 100 m/s','Exceed 100 m/s airspeed'],
  ['alt_600','🏔️','云端之上','Above Clouds','高度超过 600 m','Climb above 600 m'],
  ['dist_50','🗺️','五十公里','Fifty Klicks','累计飞行 50 km','Fly 50 km total'],
  ['dist_200','🌍','环球信使','Globe Courier','累计飞行 200 km','Fly 200 km total'],
  ['time_30','⏱️','半小时机长','Half-hour Captain','累计飞行 30 分钟','Fly 30 minutes total'],
  ['drop_hit','📦','精准空投','Pinpoint Drop','空投命中目标圈','Hit a drop target'],
  ['drop_10','🎁','空投专家','Drop Expert','累计空投命中 10','Hit 10 drop targets'],
  ['rescue_1','🛟','救援者','Rescuer','完成一次救援','Complete a rescue'],
  ['race_win','🏁','战胜幽灵','Ghost Buster','竞速刷新最佳成绩','Beat your race best'],
  ['daily_1','📅','每日打卡','Daily Pilot','完成每日航线','Finish a daily route'],
  ['stars_10','⭐','十星飞行员','Ten Stars','累计获得 10 星','Earn 10 stars total'],
  ['stars_40','🌟','四十星','Forty Stars','累计获得 40 星','Earn 40 stars total'],
  ['stars_100','💫','百星传奇','Hundred-Star Legend','累计获得 100 星','Earn 100 stars total'],
  ['perfect','👑','完美航线','Perfect Route','一关全环无损伤三星','All rings, no damage, 3 stars'],
  ['fuel_saver','⛽','节油标兵','Fuel Miser','余油 60% 以上完成航线','Finish with 60%+ fuel'],
  ['glide_land','🪂','无动力降落','Dead-stick Landing','油尽后滑翔降落','Land after fuel exhaustion'],
  ['night_owl','🦉','夜航者','Night Flyer','在夜幕港湾完成航线','Finish a Nightfall Harbour route'],
  ['storm_rider','⛈️','风暴骑士','Storm Rider','在风暴云海完成航线','Finish a Storm Cloudsea route'],
  ['aurora','🌌','极光见证者','Aurora Witness','在极光冰原完成航线','Finish an Aurora Icecap route'],
  ['volcano','🌋','火山口','Crater Runner','在火山岛完成航线','Finish a Volcano Isle route'],
  ['collector','✨','星标收藏家','Star Collector','自由飞行收集 20 星标','Collect 20 free-flight stars'],
  ['all_maps','🧭','八图巡礼','Eight-map Tour','八张地图各完成一次','Finish on all 8 maps'],
  ['all_planes','🛩️','机队巡礼','Fleet Tour','驾驶过 6 种机型','Fly 6 different aircraft'],
  ['cargo_intact','💎','完璧归赵','Cargo Pristine','货物完好 100% 送达','Deliver cargo at 100%'],
];
export const ACHIEVEMENTS = ACH_DEFS.map(a => ({ id:a[0], icon:a[1], zh:a[2], en:a[3], descZh:a[4], descEn:a[5] }));

export const I18N = {
  zh: {
    title:'苍穹航线 II', subtitle:'SKYWARD COURIER II · 穿环 · 送货 · 竞速 · 特技',
    fly:'开始飞行', hangar:'机库图鉴', maps:'地图与航线', modes:'选择模式', settings:'设置',
    stats:'飞行统计', achievements:'成就', tutorial:'飞行教程', back:'返回', start:'起飞',
    plane:'机型', map:'地图', mode:'模式', level:'关卡', skin:'涂装', locked:'未解锁',
    needStars:n=>`需要 ${n} 星解锁`, best:'最佳', stars:'星级', par:'标准时间',
    speed:'空速', alt:'高度', vspeed:'升降率', heading:'航向', fuel:'油量', rings:'光环',
    time:'计时', score:'分数', cargo:'货物', hull:'机体', target:'目标', dist:'距离',
    stall:'失速!', terrain:'地形!', lowFuel:'油量低!', paused:'已暂停', resume:'继续飞行',
    restart:'重新开始', quit:'返回标题', results:'航线结算', crashed:'坠毁', landed:'降落成功',
    complete:'任务完成', failed:'任务失败', next:'下一关', retry:'再来一次', menu:'主菜单',
    ringHit:'穿环!', ringMiss:'漏环', dropNow:'按 B 空投', dropHit:'空投命中!', dropMiss:'空投偏了',
    collect:'星标 +1', combo:'连击', newBest:'新纪录!', ghost:'幽灵', daily:'每日航线',
    sens:'操纵灵敏度', invertY:'反转俯仰 (Y)', quality:'画质', volume:'音量', language:'语言',
    assist:'辅助驾驶', assistOff:'关', assistOn:'开（自动配平）', high:'高', med:'中', low:'低',
    totalTime:'总飞行时长', totalDist:'总里程', totalRings:'累计穿环', crashes:'坠毁次数',
    landings:'降落次数', bestRace:'竞速最佳', dropsHit:'空投命中', starsTotal:'总星数',
    flights:'出击次数', achDone:'已解锁成就', resetSave:'清除存档', confirmReset:'再点一次确认清除',
    tutorialBody:'', gear:'起落架', flaps:'襟翼', throttle:'油门', brake:'刹车',
    viewChase:'追尾视角', viewCockpit:'座舱视角', viewTop:'俯瞰视角',
    goRing:'飞向光环', goLand:'前往跑道降落', goDrop:'飞往求救点空投', goFinish:'冲向终点',
    rescueLeft:'剩余救援', stuntTarget:'目标分数', timeLeft:'剩余时间',
    unlockPlane:'新机型解锁!', achUnlock:'成就解锁', wind:'风', thermal:'上升气流!',
    damage:'机体受损', gentle:'轻柔触地', hard:'重着陆', perfectLand:'完美降落!',
    route:'航线', trial:'试炼', rescue:'救援', freeDesc:'自由探索，无时限，Esc 结束',
    endFlight:'结束飞行', collected:'已收集', landmarks:'地标',
  },
  en: {
    title:'Skyward Courier II', subtitle:'SKYWARD COURIER II · RINGS · CARGO · RACING · STUNTS',
    fly:'Fly', hangar:'Hangar & Codex', maps:'Maps & Routes', modes:'Choose Mode', settings:'Settings',
    stats:'Flight Statistics', achievements:'Achievements', tutorial:'Flight Tutorial', back:'Back', start:'Take Off',
    plane:'Aircraft', map:'Map', mode:'Mode', level:'Level', skin:'Livery', locked:'Locked',
    needStars:n=>`Needs ${n} stars`, best:'Best', stars:'Stars', par:'Par time',
    speed:'Airspeed', alt:'Altitude', vspeed:'V/S', heading:'Heading', fuel:'Fuel', rings:'Rings',
    time:'Time', score:'Score', cargo:'Cargo', hull:'Hull', target:'Target', dist:'Distance',
    stall:'STALL!', terrain:'TERRAIN!', lowFuel:'LOW FUEL!', paused:'Paused', resume:'Resume',
    restart:'Restart', quit:'Title Screen', results:'Flight Debrief', crashed:'Crashed', landed:'Landed',
    complete:'Mission Complete', failed:'Mission Failed', next:'Next Level', retry:'Retry', menu:'Main Menu',
    ringHit:'Ring!', ringMiss:'Ring missed', dropNow:'Press B to drop', dropHit:'Drop on target!', dropMiss:'Drop missed',
    collect:'Star +1', combo:'Combo', newBest:'New best!', ghost:'Ghost', daily:'Daily Route',
    sens:'Control sensitivity', invertY:'Invert pitch (Y)', quality:'Quality', volume:'Volume', language:'Language',
    assist:'Flight assist', assistOff:'Off', assistOn:'On (auto-trim)', high:'High', med:'Medium', low:'Low',
    totalTime:'Total flight time', totalDist:'Total distance', totalRings:'Rings threaded', crashes:'Crashes',
    landings:'Landings', bestRace:'Best race', dropsHit:'Drops on target', starsTotal:'Total stars',
    flights:'Sorties', achDone:'Achievements', resetSave:'Erase save', confirmReset:'Click again to confirm',
    tutorialBody:'', gear:'Gear', flaps:'Flaps', throttle:'Throttle', brake:'Brake',
    viewChase:'Chase view', viewCockpit:'Cockpit view', viewTop:'Overhead view',
    goRing:'Fly to the ring', goLand:'Land on the strip', goDrop:'Drop at the SOS', goFinish:'Race to the finish',
    rescueLeft:'Rescues left', stuntTarget:'Target score', timeLeft:'Time left',
    unlockPlane:'New aircraft unlocked!', achUnlock:'Achievement', wind:'Wind', thermal:'Thermal!',
    damage:'Hull damaged', gentle:'Gentle touchdown', hard:'Hard landing', perfectLand:'Perfect landing!',
    route:'Route', trial:'Trial', rescue:'Rescue', freeDesc:'Explore freely, no timer, Esc to end',
    endFlight:'End flight', collected:'Collected', landmarks:'Landmarks',
  },
};
