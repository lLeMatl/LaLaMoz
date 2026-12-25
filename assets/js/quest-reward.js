/* Lazy two-quest celebration. No media request before eligibility. */
(function () {
  'use strict';
  const key = 'aop.reward.two-quests.v1';
  let running = false, attempted = false;
  try { attempted = localStorage.getItem(key) === 'played'; } catch (_) {}
  window.AopQuestReward = {
    update(state) {
      if (running || attempted || !state?.settings?.onboarded ||
          !Array.isArray(state.quests) || state.quests.filter(q => q.status === 'done').length < 2) return;
      running = true;
      attempted = true; // At most one attempt per page session; failures may retry on reload.
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const fade = reduced ? 0 : 800;
      const layer = document.createElement('div');
      layer.className = 'aop-quest-reward';
      layer.setAttribute('role', 'dialog');
      layer.setAttribute('aria-modal', 'true');
      layer.setAttribute('aria-label', 'ویدئوی پاداش تکمیل دو مأموریت؛ خروج با Escape');
      layer.tabIndex = -1;
      const focus = document.activeElement;
      const siblings = [...document.body.children].filter(el => el instanceof HTMLElement && !['SCRIPT','STYLE','LINK'].includes(el.tagName));
      const inert = siblings.map(el => [el, el.inert]);
      siblings.forEach(el => { el.inert = true; });
      const overflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      document.body.appendChild(layer);
      layer.focus({preventScroll: true});
      let video, started = false, ended = false, watchdog, startTimer, fadeTimer;
      const finish = () => {
        if (ended) return;
        ended = true;
        clearTimeout(watchdog); clearTimeout(startTimer); clearTimeout(fadeTimer);
        document.removeEventListener('keydown', escape);
        if (video) { video.pause(); video.removeAttribute('src'); video.load(); }
        layer.classList.remove('is-visible');
        setTimeout(() => {
          layer.remove();
          inert.forEach(([el, value]) => { el.inert = value; });
          document.body.style.overflow = overflow;
          if (focus?.isConnected) focus.focus({preventScroll: true});
          running = false;
        }, fade);
      };
      const escape = e => { if (e.key === 'Escape') { e.preventDefault(); finish(); } };
      document.addEventListener('keydown', escape);
      requestAnimationFrame(() => {
        if (ended) return;
        layer.classList.add('is-visible');
        // Wait for full black, then exactly 100ms before requesting playback.
        fadeTimer = setTimeout(() => {
          startTimer = setTimeout(() => {
            if (ended) return;
            video = document.createElement('video');
            video.className = 'aop-quest-reward-video';
            video.playsInline = true;
            video.preload = 'none';
            video.controls = false;
            video.setAttribute('disablepictureinpicture', '');
            video.addEventListener('playing', () => {
              started = true;
              attempted = true;
              try { localStorage.setItem(key, 'played'); } catch (_) {}
              clearTimeout(watchdog);
            });
            video.addEventListener('ended', finish);
            video.addEventListener('error', finish);
            // Also recover if a started video subsequently stalls for ten seconds.
            const stalled = () => { if (!started) return; clearTimeout(watchdog); watchdog = setTimeout(finish, 10000); };
            video.addEventListener('waiting', stalled);
            video.addEventListener('stalled', stalled);
            video.src = './VID_20261202_192047_882.mp4';
            layer.appendChild(video);
            watchdog = setTimeout(finish, 10000);
            const play = video.play();
            if (play?.catch) play.catch(finish);
          }, 100);
        }, fade);
      });
    }
  };
})();
