(function () {
  const cap = window.Capacitor;
  if (!cap || !cap.isNativePlatform || !cap.isNativePlatform() || cap.getPlatform() !== 'android') return;
  const panel = document.getElementById('settings-panel-basics');
  if (!panel || document.getElementById('native-app-version-card')) return;
  const card = document.createElement('div');
  card.id = 'native-app-version-card';
  card.className = 'p-4 rounded-2xl bg-white/[0.03] border border-slate-800 space-y-2';
  const heading = document.createElement('h3');
  heading.className = 'font-semibold text-sm text-white';
  heading.textContent = 'Android-App';
  const status = document.createElement('p');
  status.className = 'text-xs text-slate-300';
  status.textContent = 'Version wird ermittelt …';
  card.append(heading, status);
  panel.prepend(card);
  Promise.resolve().then(() => cap.Plugins.DominionUpdate.getVersion()).then(info => {
    if (info.packageName !== 'app.dominion.mobile.test' || !Number.isSafeInteger(info.versionCode) || typeof info.versionName !== 'string') throw new Error('Invalid version');
    status.textContent = 'Installierte Version: ' + info.versionName + ' (Build ' + info.versionCode + ') · TEST';
  }).catch(() => {
    status.textContent = 'Installierte Android-Version konnte nicht ermittelt werden.';
  });
})();
