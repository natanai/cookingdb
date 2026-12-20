import { siteBehavior } from '../site-behavior.js';

export function recipeInitial(title) {
  const letter = title.trim().normalize('NFD').replace(/^['"“‘]+/, '').charAt(0).toUpperCase();
  return /^[A-Z]$/.test(letter) ? letter : '#';
}

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function createAlphabetWheel(pulse) {
  const root = document.getElementById('alphabet');
  const heading = root.closest('.index-heading');
  const trigger = document.getElementById('letter-wheel');
  const roller = trigger.querySelector('.letter-roller');
  const picker = document.getElementById('letter-options');
  let groups = [];
  let current = 0;
  let startScroll = 0;
  let startIndex = 0;
  let wheelTimer;
  let jumpedTo = null;
  let gesture = null;
  let skipClick = false;
  let wheelAmount = 0;
  let lastWheel = 0;

  // A stable set of slots keeps pointer capture intact as the letters change.
  const slots = Array.from({ length: 5 }, (_, i) => {
    const option = document.createElement('div');
    option.id = 'initial-option-' + i;
    option.setAttribute('role', 'option');
    picker.append(option);
    return option;
  });

  function paint() {
    const letter = groups[current]?.[0] || '';
    roller.textContent = letter;
    trigger.setAttribute('aria-label', 'Jump to letter' + (letter ? ', ' + letter : ''));
    trigger.title = letter ? 'Jump to letter · ' + letter : '';
    if (picker.hidden) return;
    const first = clamp(current - 2, 0, Math.max(0, groups.length - slots.length));
    slots.forEach((option, i) => {
      const index = first + i;
      option.hidden = !groups[index];
      option.textContent = groups[index]?.[0] || '';
      option.dataset.index = index;
      option.setAttribute('aria-posinset', String(index + 1));
      option.setAttribute('aria-setsize', String(groups.length));
      option.setAttribute('aria-selected', String(index === current));
      if (index === current) picker.setAttribute('aria-activedescendant', option.id);
    });
  }

  function clearJump() {
    groups[current]?.[1].removeAttribute('data-landed');
    jumpedTo = null;
  }

  function followScroll() {
    if (!groups.length || gesture || (jumpedTo !== null && Math.abs(window.scrollY - jumpedTo) < 1)) return;
    if (!picker.hidden && window.scrollY !== startScroll) close();
    clearJump();
    const line = heading.getBoundingClientRect().bottom + 2;
    const atEnd = window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
    let index = groups.length - 1;
    while (!atEnd && index > 0 && groups[index][1].getBoundingClientRect().top > line) index--;
    if (current !== index) {
      current = index;
      paint();
    }
  }

  function jump(index) {
    if (!groups.length) return;
    const next = clamp(index, 0, groups.length - 1);
    if (next !== current) pulse();
    clearJump();
    current = next;
    const row = groups[current][1];
    const top = row.getBoundingClientRect().top + window.scrollY - heading.offsetHeight;
    window.scrollTo({ top, behavior: 'instant' });
    // Near the bottom several initials may share one scroll position. Mark the
    // chosen row until the next manual scroll, without padding out the list.
    jumpedTo = window.scrollY;
    row.dataset.landed = '';
    paint();
  }

  function placePicker(pointer) {
    const box = trigger.getBoundingClientRect();
    const width = picker.offsetWidth;
    const height = picker.offsetHeight;
    const x = pointer ? Math.min(box.left, pointer.clientX) - width - 10 : box.right - width;
    const y = pointer ? pointer.clientY - height / 2 : box.bottom;
    picker.style.left = clamp(x, 4, window.innerWidth - width - 4) + 'px';
    picker.style.top = clamp(y, 4, window.innerHeight - height - 4) + 'px';
  }

  function open(pointer, focus = !pointer) {
    if (picker.hidden) {
      startScroll = window.scrollY;
      startIndex = current;
      picker.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      paint();
    }
    placePicker(pointer);
    if (focus) picker.focus({ preventScroll: true });
  }

  function stopAutoClose() {
    clearTimeout(wheelTimer);
    wheelTimer = undefined;
  }

  function close(restore = false) {
    stopAutoClose();
    if (gesture) clearTimeout(gesture.timer);
    gesture = null;
    if (picker.hidden) return;
    const restoreFocus = document.activeElement === picker;
    picker.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (restore) {
      clearJump();
      window.scrollTo({ top: startScroll, behavior: 'instant' });
      current = startIndex;
      jumpedTo = window.scrollY;
      paint();
    }
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }

  root.addEventListener('pointerdown', (event) => {
    if (trigger.disabled || !event.isPrimary || event.button !== 0) return;
    stopAutoClose();
    // Scrolling under a held mouse can otherwise start a native drag on a
    // recipe link newly under the pointer, cancelling this gesture in Chromium.
    if (event.pointerType === 'mouse') {
      event.preventDefault();
      if (picker.hidden) trigger.focus({ preventScroll: true });
    }
    skipClick = false;
    const start = { id: event.pointerId, y: event.clientY, index: current, held: false };
    gesture = start;
    start.timer = setTimeout(() => {
      start.held = true;
      open(event);
    }, 230);
    event.target.setPointerCapture(event.pointerId);
  });

  root.addEventListener('pointermove', (event) => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const dy = event.clientY - gesture.y;
    if (!gesture.held && Math.abs(dy) < 5) return;
    clearTimeout(gesture.timer);
    gesture.held = true;
    open(event);
    const remaining = dy > 0 ? groups.length - 1 - gesture.index : gesture.index;
    const room = dy > 0 ? window.innerHeight - gesture.y : gesture.y;
    const stepSize = remaining ? clamp((room - 8) / remaining, 14, 20) : 20;
    const steps = Math.round(Math.abs(dy) / stepSize);
    const target = clamp(gesture.index + Math.sign(dy) * steps, 0, groups.length - 1);
    if (current !== target) jump(target);

    // When the heading is stuck at the top, there may be less than a
    // finger-width to move back. Keep turning until the finger moves away.
    if (remaining && Math.abs(dy) + 12 >= room) {
      const direction = Math.sign(dy);
      const held = gesture;
      function turn() {
        const next = current + direction;
        if (held !== gesture || !groups[next]) return;
        jump(next);
        held.index = next;
        held.y = event.clientY;
        held.timer = setTimeout(turn, 135);
      }
      held.timer = setTimeout(turn, 135);
    }
  });

  root.addEventListener('pointerup', (event) => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const { timer, held } = gesture;
    clearTimeout(timer);
    gesture = null;
    if (held) {
      skipClick = true;
      close();
    }
  });

  function cancelPointer(event) {
    if (gesture?.id === event.pointerId) close(true);
  }
  root.addEventListener('pointercancel', cancelPointer);
  root.addEventListener('lostpointercapture', cancelPointer);
  root.addEventListener('contextmenu', event => event.preventDefault());
  root.addEventListener('click', event => {
    if (skipClick && event.detail) { skipClick = false; return; }
    if (trigger.disabled) return;
    const option = event.target.closest('[role="option"]');
    if (option) {
      jump(Number(option.dataset.index));
      close();
    } else if (trigger.contains(event.target)) {
      if (picker.hidden) open();
      else close();
    }
  });

  root.addEventListener('keydown', event => {
    if (trigger.disabled || event.altKey || event.metaKey || event.ctrlKey) return;
    stopAutoClose();
    const key = event.key;
    const target = { ArrowUp: current - 1, ArrowDown: current + 1, Home: 0, End: groups.length - 1 }[key];
    if (key === 'Escape') close(true);
    else if (key === 'Enter' || key === ' ') {
      if (picker.hidden) open();
      else {
        jump(current);
        close();
        groups[current][1].querySelector('a').focus({ preventScroll: true });
      }
    } else if (target !== undefined) {
      jump(target);
    } else if (/^[a-z#]$/i.test(key)) {
      const match = groups.findIndex(([letter]) => letter === key.toUpperCase());
      if (match >= 0) jump(match);
    } else return;
    event.preventDefault();
  });

  root.addEventListener('wheel', event => {
    if (trigger.disabled || gesture || event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    const now = performance.now();
    if (now - lastWheel > 180 || event.deltaY * wheelAmount < 0) wheelAmount = 0;
    lastWheel = now;
    wheelAmount += event.deltaY;
    if (event.deltaMode || Math.abs(wheelAmount) >= 36) {
      // The button can move up as the heading sticks. Keep the open wheel
      // under a stationary mouse so the next notch also changes letters.
      const hovering = picker.hidden || wheelTimer !== undefined;
      if (picker.hidden) open(null, false);
      jump(current + Math.sign(wheelAmount));
      if (hovering) {
        placePicker();
        clearTimeout(wheelTimer);
        wheelTimer = setTimeout(() => close(), 1050);
      }
      wheelAmount = 0;
    }
  }, { passive: false });

  document.addEventListener('pointerdown', event => {
    if (!root.contains(event.target)) close();
  });
  document.addEventListener('focusin', event => {
    if (!root.contains(event.target)) close();
  });
  window.addEventListener('pagehide', () => close());
  siteBehavior.onScrollFrame(followScroll);
  siteBehavior.onViewportChange(() => {
    if (!picker.hidden && !gesture) placePicker();
    followScroll();
  }, { immediate: false });

  return {
    update(rows) {
      close();
      clearJump();
      groups = Array.from(rows);
      current = 0;
      root.hidden = !groups.length;
      trigger.disabled = groups.length < 2;
      paint();
      followScroll();
    },
  };
}
