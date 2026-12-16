// Set the saved color scheme before the first paint on either page.
(() => {
  const root=document.documentElement;
  try {
    if (localStorage.getItem("qp.theme")==="light") root.dataset.theme="light";
  } catch { /* Storage may be disabled. */ }
  document.addEventListener("DOMContentLoaded",()=>{
    const button=document.getElementById("theme");
    function sync() {
      const light=root.dataset.theme==="light";
      button.title=light?"切换深色模式":"切换浅色模式";
      button.setAttribute("aria-label",button.title);
      button.querySelector("use").setAttribute("href",light?"#i-moon":"#i-sun");
    }
    sync();
    button.addEventListener("click",()=>{
      const mode=root.dataset.theme==="light"?"dark":"light";
      root.dataset.theme=mode;
      try {localStorage.setItem("qp.theme",mode);} catch { /* Only apply the current page. */ }
      sync();
      document.dispatchEvent(new Event("quantpulse:theme"));
    });
  });
})();
