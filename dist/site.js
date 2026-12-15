const intro = document.querySelector('#intro');
window.addEventListener('load', () => window.setTimeout(() => intro.classList.add('done'), 720));

const siteHeader = document.querySelector('.site-header');
const updateHeader = () => siteHeader.classList.toggle('scrolled', window.scrollY > 80);
updateHeader();
window.addEventListener('scroll', updateHeader, { passive: true });
window.addEventListener('load', updateHeader);
window.addEventListener('pageshow', updateHeader);
window.addEventListener('hashchange', () => window.requestAnimationFrame(updateHeader));

const menuButton = document.querySelector('.menu-button');
const menu = document.querySelector('#menu');
menuButton.addEventListener('click', () => {
  const open = menu.classList.toggle('open');
  menuButton.setAttribute('aria-expanded', String(open));
});
menu.querySelectorAll('a').forEach(link => link.addEventListener('click', () => {
  menu.classList.remove('open');
  menuButton.setAttribute('aria-expanded', 'false');
}));

const observer = new IntersectionObserver(entries => {
  entries.forEach(entry => {
    if (entry.isIntersecting) {
      entry.target.classList.add('visible');
      observer.unobserve(entry.target);
    }
  });
}, { threshold: 0.14 });
document.querySelectorAll('.reveal').forEach(element => observer.observe(element));
