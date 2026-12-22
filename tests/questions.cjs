// Answers Posterix's own confirm and prompt cards during a browser test, the way a person would.
//   await autoAnswer(page);                      before page.goto: says yes to everything
//   await setAnswers(page, { text: 'Agency' });  what to type (a list is used in order), or { yes: false } to press the other button
//   await askedTexts(page);                      everything that was asked so far
async function autoAnswer(page, first) {
  await page.addInitScript((start) => {
    window.__answers = Object.assign({ yes: true, text: '' }, start);
    window.__asked = [];
    new MutationObserver((records) => records.forEach((r) => r.addedNodes.forEach((d) => {
      if (!d.matches || !d.matches('dialog.ask')) return;
      window.__asked.push(d.innerText);
      const input = d.querySelector('.ask-input'), a = window.__answers;
      if (input) { input.value = Array.isArray(a.text) ? a.text.shift() : a.text; d.querySelector('.ask-yes').click(); }
      else (a.yes === false && d.querySelector('.ask-no') || d.querySelector('.ask-yes')).click();
    }))).observe(document, { childList: true, subtree: true });
  }, first || {});
}
const setAnswers = (page, a) => page.evaluate((x) => { Object.assign(window.__answers, x); }, a);
const askedTexts = (page) => page.evaluate(() => window.__asked);
module.exports = { autoAnswer, setAnswers, askedTexts };
