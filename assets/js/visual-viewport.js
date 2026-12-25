(function(){
  var d=document,root=d.documentElement,vv=window.visualViewport,raf=0;
  var coarse=window.matchMedia&&matchMedia('(pointer: coarse)');
  var baseline=window.innerHeight,baselineWidth=window.innerWidth,reveal=false,focusTimer=0;
  function isField(el){
    if(!el||!el.tagName||el.disabled||el.readOnly)return false;
    var t=el.tagName;
    if(t==='TEXTAREA'||t==='SELECT')return true;
    if(t==='INPUT')return !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/.test((el.type||'text').toLowerCase());
    return !!el.isContentEditable;
  }
  function keepFieldVisible(){
    var el=d.activeElement;
    if(!coarse||!coarse.matches||!isField(el)||!el.isConnected)return;
    if(el.closest&&el.closest('.aop-chat'))return; // The chat has its own viewport-sized composer.
    var r=el.getBoundingClientRect(),top=vv?vv.offsetTop:0,bottom=top+(vv?vv.height:window.innerHeight);
    // Do not recenter the document on every focus/viewport pan or animate behind the keyboard.
    // Large auto-growing editors keep their own text/caret behavior, without an inner scrollbar.
    if(r.bottom>bottom-12||r.top<top+12){
      try{el.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});}catch(_){}
    }
  }
  function apply(){
    raf=0;
    var h=vv?vv.height:window.innerHeight,top=vv?vv.offsetTop:0;
    var typing=isField(d.activeElement);
    var unzoomed=!vv||Math.abs(vv.scale-1)<.02;
    // Some browsers resize both viewports; comparing innerHeight to vv.height alone misses them.
    if(Math.abs(window.innerWidth-baselineWidth)>80){baseline=window.innerHeight;baselineWidth=window.innerWidth;}
    if(!typing&&unzoomed)baseline=Math.max(baseline,window.innerHeight);
    var shrunk=unzoomed&&Math.max(window.innerHeight-h,baseline-h)>120;
    // Keyboard-open is decided by what actually happened (a field is focused *and* the
    // visual viewport lost >120px), not by pointer type: tablets with a trackpad,
    // touch laptops and iOS in "fine pointer" mode all report pointer:fine while the
    // on-screen keyboard still opens. `coarse` now only gates the recentring below,
    // where a desktop scroll jump would be the worse outcome.
    root.style.setProperty('--aop-vh',Math.round(h*100)/100+'px');
    root.style.setProperty('--aop-vt',Math.round(top*100)/100+'px');
    root.classList.toggle('aop-kb',typing&&shrunk);
    if(root.classList.contains('aop-chat-open')&&(window.pageYOffset||root.scrollTop))window.scrollTo(0,0);
    window.dispatchEvent(new Event('aop:viewport-change'));
    if(reveal){reveal=false;keepFieldVisible();}
  }
  function schedule(){if(!raf)raf=requestAnimationFrame(apply);}
  function resized(){reveal=true;schedule();}
  apply();
  if(vv){vv.addEventListener('resize',resized);vv.addEventListener('scroll',schedule);}
  window.addEventListener('resize',resized);
  window.addEventListener('orientationchange',function(){baseline=0;baselineWidth=window.innerWidth;schedule();});
  d.addEventListener('focusin',function(){
    clearTimeout(focusTimer);reveal=true;schedule();
    focusTimer=setTimeout(function(){reveal=true;schedule();},320);
  });
  d.addEventListener('focusout',function(){clearTimeout(focusTimer);schedule();});
})();
