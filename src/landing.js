import { createAmbient } from './landing-shader.js';

export function isLandingRoute() {
  return !location.hash || ['#/home', '#landing-main'].includes(location.hash);
}
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
let disposeLanding = null;

function mountLanding() {
  const root = document.querySelector('#landing');
  const hero = root.querySelector('.gf-hero');
  const stage = root.querySelector('#gf-product-stage');
  const story = root.querySelector('#flow-story');
  const board = root.querySelector('#gf-flow-board');
  const steps = [...root.querySelectorAll('[data-story-step]')];
  const canvas = root.querySelector('#gf-ambient');
  const dock = root.querySelector('.gf-dock');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = matchMedia('(min-width: 901px) and (min-height: 900px)');
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let ambient = null, frame = 0, heroVisible = true, dirty = true, lastDraw = 0, clock = 0, lastTime = 0;
  let pointerX = 0, pointerY = 0, smoothX = 0, smoothY = 0, heroProgress = 0;
  const task = root.querySelector('#gf-demo-task');
  let taskStep = Number(task.parentElement.dataset.demoColumn);
  const moveTask = root.querySelector('#gf-move-task');
  const reply = root.querySelector('.gf-demo-reply');
  const replyButton = root.querySelector('#gf-chat-reply');

  const schedule = () => {
    if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
  };
  const resize = () => {
    ambient?.resize(hero.clientWidth, hero.clientHeight);
    dirty = true;
    schedule();
  };
  const updateMode = () => {
    root.classList.toggle('gf-motion', !reduced.matches);
    ambient?.destroy(); ambient = null;
    // CSS aurora is intentional on phones, reduced motion, and unsupported devices.
    if (!reduced.matches && matchMedia('(min-width: 769px)').matches) ambient = createAmbient(canvas);
    canvas.hidden = !ambient;
    canvas.dataset.renderer = ambient ? 'webgl2' : 'css';
    smoothX = smoothY = pointerX = pointerY = 0;
    resize();
  };
  function paintMotion() {
    const heroRect = hero.getBoundingClientRect();
    heroProgress = clamp(-heroRect.top / Math.max(heroRect.height * .65,1));
    const depth = !reduced.matches && finePointer.matches && innerWidth > 620;
    stage.style.setProperty('--hero-rx', `${depth ? (7 + smoothY * -2) * (1-heroProgress) : 0}deg`);
    stage.style.setProperty('--hero-ry', `${depth ? (-3 + smoothX * 2) * (1-heroProgress) : 0}deg`);
    root.style.setProperty('--note-y', `${depth ? -heroProgress * 18 + smoothY * -3 : 0}px`);
    const rect = story.getBoundingClientRect();
    const scrub = desktop.matches && !reduced.matches;
    const progress = scrub ? clamp(-rect.top / Math.max(story.offsetHeight-innerHeight,1)) : 1;
    const assembly = scrub ? clamp(progress / .3) : 1;
    const team = scrub ? clamp((progress-.28)/.28) : 1;
    const done = scrub ? clamp((progress-.62)/.3) : 1;
    board.style.setProperty('--assembly', assembly.toFixed(3));
    board.style.setProperty('--team', team.toFixed(3));
    board.style.setProperty('--done', done.toFixed(3));
    board.dataset.scVerifyState = `${assembly.toFixed(2)},${team.toFixed(2)},${done.toFixed(2)}`;
    const active = progress < .33 ? 0 : progress < .67 ? 1 : 2;
    steps.forEach((step,i) => step.classList.toggle('is-active',!scrub || i===active));
    dock.classList.toggle('is-scrolled',scrollY>30);
    const featuresTop = root.querySelector('#features').getBoundingClientRect().top;
    root.querySelectorAll('[data-section]').forEach(button=>{
      const current = button.dataset.section === 'features' ? featuresTop < innerHeight*.5 : rect.top < innerHeight*.5 && rect.bottom>innerHeight*.5;
      if (current) button.setAttribute('aria-current','location'); else button.removeAttribute('aria-current');
    });
    return heroProgress;
  }
  function tick(time) {
    frame = 0;
    if (document.hidden) return;
    const easing = !reduced.matches && heroVisible && (Math.abs(smoothX-pointerX)>.001 || Math.abs(smoothY-pointerY)>.001);
    if (easing) { smoothX += (pointerX-smoothX)*.08; smoothY += (pointerY-smoothY)*.08; }
    if (dirty || easing) { paintMotion(); dirty = false; }
    if (ambient && heroVisible && time-lastDraw>32) {
      clock += lastTime ? Math.min((time-lastTime)/1000,.05) : 0;
      ambient.draw(clock,smoothX,smoothY,heroProgress);
      lastDraw = time;
    }
    lastTime = time;
    if ((ambient && heroVisible) || easing) schedule();
  }
  const visibility = () => {
    if (document.hidden) { cancelAnimationFrame(frame); frame=0; lastTime=0; }
    else { dirty=true; schedule(); }
  };
  const observer = new IntersectionObserver(entries=>{ heroVisible=entries[0].isIntersecting; lastTime=0; dirty=true; schedule(); });
  observer.observe(hero);
  const resizeObserver = new ResizeObserver(resize); resizeObserver.observe(hero);
  window.addEventListener('scroll',()=>{ dirty=true; schedule(); },{...options,passive:true});
  window.addEventListener('resize',resize,{...options,passive:true});
  document.addEventListener('visibilitychange',visibility,options);
  hero.addEventListener('pointermove',event=>{
    if (!finePointer.matches || reduced.matches) return;
    pointerX=(event.clientX/innerWidth-.5)*2;
    pointerY=(event.clientY/innerHeight-.5)*2;
    schedule();
  },{...options,passive:true});
  hero.addEventListener('pointerleave',()=>{ pointerX=pointerY=0; schedule(); },options);
  reduced.addEventListener('change',updateMode,options);
  desktop.addEventListener('change',updateMode,options);
  const gpuSize=matchMedia('(min-width: 769px)'); gpuSize.addEventListener('change',updateMode,options);
  canvas.addEventListener('webglcontextlost',event=>{
    event.preventDefault(); ambient=null; canvas.hidden=true; canvas.dataset.renderer='css';
    cancelAnimationFrame(frame); frame=0; dirty=true; schedule();
  },options);
  canvas.addEventListener('webglcontextrestored',updateMode,options);
  root.querySelectorAll('[data-section]').forEach(button=>button.addEventListener('click',()=>{
    const target=root.querySelector(`#${button.dataset.section}`);
    const heading=target.querySelector('h2'); heading.setAttribute('tabindex','-1'); heading.focus({preventScroll:true});
    target.scrollIntoView({behavior:reduced.matches?'instant':'smooth',block:'start'});
  },options));
  function updateTask() {
    root.querySelector(`[data-demo-column="${taskStep}"]`).append(task);
    const labels=['Start this task','Complete this task','Reset example'];
    moveTask.textContent=`${labels[taskStep]} →`;
    root.querySelector('#gf-task-status').textContent=`Interactive example · ${['This task is ready to start.','The task is in progress.','Task completed. The whole team moves forward.'][taskStep]}`;
    const complete=taskStep===2;
    root.querySelector('#gf-demo-percent').replaceChildren(document.createTextNode(complete?'100':'67'),Object.assign(document.createElement('span'),{textContent:'%'}));
    root.querySelector('#gf-demo-ring').style.strokeDashoffset=complete?'0':'104.72';
    root.querySelector('#gf-progress-label').textContent=`${complete?'3':'2'} of 3 example tasks done`;
  }
  moveTask.addEventListener('click',()=>{ taskStep=(taskStep+1)%3; updateTask(); moveTask.focus({preventScroll:true}); },options);
  replyButton.addEventListener('click',()=>{
    root.querySelector('#gf-chat-demo').setAttribute('aria-live','polite');
    reply.hidden=!reply.hidden;
    replyButton.textContent=reply.hidden?'Add a little momentum ↗':'Reset conversation ↶';
  },options);
  const scheduleText=[['Open space','A little room to think.'],['Research notes','Gather the ideas.'],['First draft','Make something to share.'],['14:30 · Team sync','Bring your ideas.'],['Project milestone','Pull it all together.']];
  root.querySelectorAll('[data-day]').forEach(button=>button.addEventListener('click',()=>{
    root.querySelectorAll('[data-day]').forEach(day=>day.setAttribute('aria-pressed',String(day===button)));
    const [title,description]=scheduleText[Number(button.dataset.day)];
    root.querySelector('#gf-calendar-event').replaceChildren(document.createTextNode(title),Object.assign(document.createElement('small'),{textContent:description}));
  },options));
  updateMode();
  return () => {
    controller.abort(); observer.disconnect(); resizeObserver.disconnect(); cancelAnimationFrame(frame);
    ambient?.destroy(); canvas.hidden=true; root.classList.remove('gf-motion');
  };
}

function syncLanding() {
  const visible=isLandingRoute();
  document.body.classList.toggle('landing-page',visible);
  if (visible && !disposeLanding) {
    document.title='GroupFlow · Find your team’s flow';
    disposeLanding=mountLanding();
    window.scrollTo(0,0);
  } else if (!visible && disposeLanding) {
    disposeLanding(); disposeLanding=null; window.scrollTo(0,0);
  }
}
window.addEventListener('hashchange',syncLanding);
window.addEventListener('pagehide',()=>{ disposeLanding?.(); disposeLanding=null; });
window.addEventListener('pageshow',syncLanding);
syncLanding();
