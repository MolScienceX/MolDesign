(() => {
  const questions = [...document.querySelectorAll('.faq-questions details')];
  const language = document.querySelector('.language');
  function show(question, scroll) {
    questions.forEach(item => { item.open = item === question; });
    language.hash = question ? question.id : '';
    if (!question || !scroll) return;
    const y = question.getBoundingClientRect().top;
    if (y < 0 || y > innerHeight * .5) {
      question.scrollIntoView({ block: 'start' });
    }
  }
  function readAddress() {
    const question = questions.find(item => '#' + item.id === location.hash);
    const small = matchMedia('(max-width: 880px), (max-aspect-ratio: 4/5)').matches;
    show(question || (small ? null : questions[0]), !!question);
  }
  for (const question of questions) {
    question.querySelector('summary').addEventListener('click', event => {
      event.preventDefault();
      const selected = question.open ? null : question;
      show(selected, true);
      const url = new URL(location.href);
      url.hash = selected ? selected.id : '';
      history.replaceState(null, '', url);
    });
  }
  window.addEventListener('hashchange', readAddress);
  readAddress();
})();
