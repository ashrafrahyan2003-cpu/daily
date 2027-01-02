// Main-frame adapter for Daily on iPad. No account data crosses the navigation bridge.
(() => {
  const port = window.webkit?.messageHandlers?.dailyPad;
  if (!port || location.origin !== 'https://ashrafrahyan2003-cpu.github.io' ||
      !['/daily/', '/daily/index.html'].includes(location.pathname)) return;
  const nav = document.getElementById('nav');
  const main = document.getElementById('main');
  if (!nav || !main) return;

  const style = document.createElement('style');
  style.textContent = `
    :root { --rail:0px!important; --dock:0px!important; --safe-top:0px!important; --safe-bottom:0px!important }
    #nav { display:none!important }
    body .app { grid-template-columns:minmax(0,1fr)!important }
    #main { width:100%; margin-inline:auto; padding-inline:clamp(16px,4vw,48px); padding-top:20px }
    #main input, #main textarea, #main select, .pane input, .pane textarea { font-size:max(16px,1em) }
    #main .btn,.sheet .btn { min-height:44px }
    #main .front { min-height:min(65svh,600px) }
    #calendarFrame { inset:0; width:100%; height:100dvh }
    #main:has(#lf) { display:grid;place-items:center;min-height:90dvh;padding-bottom:24px }
    #main:has(#lf)>div { width:100%; margin:0!important }
    #lf input { min-height:48px }
    @media(min-width:700px) {
      #main .nextTask h2 { font-size:clamp(36px,5vw,54px) }
      #main .today-plan.front { min-height:0 }
      #main .tt .play { min-height:42px }
    }
  `;
  document.head.append(style);
  let previous;
  function refresh() {
    const hint = main.querySelector('#lf')?.previousElementSibling;
    if (hint?.textContent === 'Sign in to sync your phone and laptop.') {
      hint.textContent = 'Sign in with your Daily account to sync this iPad.';
    }
    const selected = [...nav.querySelectorAll('[data-tab][aria-current=true]')].find(el => el.dataset.tab !== 'more');
    const state = {
      type:'state', login:!!main.querySelector('#lf'),
      ready:!!selected && !document.body.classList.contains('out') && !!window.DailyCalendar?.account(),
      tab:selected?.dataset.tab || 'today', dark:document.documentElement.classList.contains('dark')
    };
    const key = JSON.stringify(state);
    if (key !== previous) { previous = key; port.postMessage(state); }
  }
  const observer = new MutationObserver(refresh);
  observer.observe(nav,{subtree:true,attributes:true,attributeFilter:['aria-current']});
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  observer.observe(document.body,{attributes:true,attributeFilter:['class']});
  observer.observe(main,{childList:true});
  refresh();

  window.dailyPadOpen = key => {
    if (document.getElementById('layer')?.childElementCount) return;
    if (key === 'appearance') document.getElementById('appearance')?.click();
    else if (['add','food','capture'].includes(key)) window.dailyWidgetOpen?.(key);
    else [...nav.querySelectorAll('button[data-tab]')].find(b => b.dataset.tab === key)?.click();
  };
  document.addEventListener('click', event => {
    if (!event.target.closest('#drive-connect,#addm')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    port.postMessage({type:'drive'});
  }, true);
})();
