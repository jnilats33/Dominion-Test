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
  const button = document.createElement('button');
  button.className = 'px-5 py-2.5 rounded-xl gold-gradient font-semibold text-xs';
  button.textContent = 'Auf Updates prüfen';
  button.disabled = true;
  const updateStatus = document.createElement('p');
  updateStatus.className = 'text-xs text-slate-300';
  card.append(heading, status, button, updateStatus);
  let installed = null;
  button.addEventListener('click', async () => {
    button.disabled = true;
    updateStatus.textContent = 'Update-Status wird geprüft …';
    let stage = 'D2: Firebase-Sitzung';
    let httpStatus = null;
    try {
      const app = roleFirebaseApp();
      const user = app.auth().currentUser;
      if (!user) throw new Error('No session');
      stage = 'D3: Anmeldetoken';
      const token = await user.getIdToken();
      if (app !== roleFirebaseApp() || user !== app.auth().currentUser) throw new Error('Session changed');
      stage = 'D4: Storage-Netzwerkzugriff';
      const response = await cap.Plugins.CapacitorHttp.get({
        url: 'https://firebasestorage.googleapis.com/v0/b/dominionapp-45bfa.firebasestorage.app/o/updates%2Ftest%2Fmanifest.json?alt=media',
        headers: { Authorization: 'Firebase ' + token, 'Cache-Control': 'no-cache' },
        disableRedirects: true, connectTimeout: 10000, readTimeout: 10000, responseType: 'json'
      });
      httpStatus = response.status;
      stage = 'D5: Storage-HTTP-Antwort';
      if (response.status !== 200) throw new Error('HTTP error');
      stage = 'D6: Manifest lesen';
      const manifest = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
      if (app !== roleFirebaseApp() || user !== app.auth().currentUser) throw new Error('Session changed');
      stage = 'D7: Manifest validieren';
      if (manifest.schemaVersion !== 1 || manifest.channel !== 'test' || manifest.packageName !== installed.packageName || !Number.isSafeInteger(manifest.versionCode) || manifest.versionCode < 1 || typeof manifest.available !== 'boolean') throw new Error('Invalid manifest');
      updateStatus.textContent = manifest.available && manifest.versionCode > installed.versionCode
        ? 'Neuere TEST-Version vorhanden. Installation noch nicht freigegeben.'
        : 'Versionsabfrage erfolgreich. Kein freigegebenes neueres Update.';
    } catch (e) {
      updateStatus.textContent = 'Versionsabfrage fehlgeschlagen (' + stage + (httpStatus === null ? '' : ', HTTP ' + httpStatus) + ').';
    } finally { button.disabled = false; }
  });
  panel.prepend(card);
  Promise.resolve().then(() => cap.Plugins.DominionUpdate.getVersion()).then(info => {
    if (info.packageName !== 'app.dominion.mobile.test' || !Number.isSafeInteger(info.versionCode) || typeof info.versionName !== 'string') throw new Error('Invalid version');
    installed = info;
    button.disabled = false;
    status.textContent = 'Installierte Version: ' + info.versionName + ' (Build ' + info.versionCode + ') · TEST';
  }).catch(() => {
    status.textContent = 'Installierte Android-Version konnte nicht ermittelt werden.';
  });
})();
