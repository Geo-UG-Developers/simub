// QR impreso de la estación → pase de lista en el panel (conserva la estación del código).
var e = new URLSearchParams(location.search).get('e') || 'SIMUB-01';
location.replace('../panel.html?pase=' + encodeURIComponent(e.slice(0, 20)));
