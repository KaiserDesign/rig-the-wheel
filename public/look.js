// Before the page is drawn, so it never opens in the wrong look.
try { if (localStorage.getItem("look") === "light") document.documentElement.dataset.look = "light"; } catch {}
