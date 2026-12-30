(() => {
  const main = document.querySelector('.catalog');
  const items = [...main.querySelectorAll('[data-section]')];
  const panels = items.map(link => document.getElementById(link.dataset.section));
  const picker = main.querySelector('.picker');
  const select = picker.querySelector('select');
  const language = document.querySelector('.language');
  const sibling = language.getAttribute('href');
  const dialog = document.querySelector('dialog');
  const video = dialog.querySelector('video');
  let current = 0;

  function render() {
    const index = panels.findIndex(panel => '#' + panel.id === location.hash);
    current = Math.max(0, index);
    if (dialog.open) dialog.close();
    panels.forEach((panel, i) => {
      panel.hidden = i !== current;
      if (i === current) items[i].setAttribute('aria-current', 'location');
      else items[i].removeAttribute('aria-current');
    });
    select.value = panels[current].id;
    language.href = sibling + '#' + select.value;
  }

  function visit(id) {
    if (id === panels[current].id) return;
    history.pushState(null, '', '#' + id);
    render();
  }

  items.forEach(link => link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.button) return;
    event.preventDefault();
    visit(link.dataset.section);
  }));
  select.addEventListener('change', () => visit(select.value));
  picker.querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
    const index = (current + Number(button.dataset.step) + items.length) % items.length;
    visit(panels[index].id);
  }));

  if (typeof dialog.showModal === 'function') {
    for (const panel of panels) {
      const watch = panel.querySelector('.watch');
      watch.addEventListener('click', e => {
        if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.button) return;
        e.preventDefault();
        dialog.querySelector('#demo-title').textContent = panel.querySelector('h2').textContent;
        dialog.querySelector('[data-source="nmr"]').hidden = panel.id !== 'nmr';
        const web = panel.dataset.recording === 'web';
        dialog.querySelector('[data-source="web"]').hidden = !web;
        const legacy = dialog.querySelector('[data-source="legacy"]');
        if (legacy) legacy.hidden = web;
        video.src = watch.href;
        dialog.showModal();
        video.play().catch(() => { /* Playback is also available from the native controls. */ });
      });
    }
    dialog.addEventListener('close', () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
    });
    dialog.addEventListener('click', event => {
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
    });
  }

  window.addEventListener('popstate', render);
  window.addEventListener('hashchange', render);
  render();
  main.classList.add('enhanced');
  picker.hidden = false;
})();
