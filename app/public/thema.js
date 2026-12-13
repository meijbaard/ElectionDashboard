// Het thema staat vast vóór de eerste verf, anders flitst de pagina. Dit is
// een los bestand en geen script in index.html: de site staat alleen scripts
// van het eigen adres toe (Content-Security-Policy: script-src 'self').
try {
  var t = localStorage.getItem('thema')
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t
} catch (e) {}
