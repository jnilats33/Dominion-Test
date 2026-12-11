(function () {
  const cap = window.Capacitor;
  if (!cap || !cap.isNativePlatform || !cap.isNativePlatform() || cap.getPlatform() !== 'android') return;
  const panel = document.getElementById('settings-panel-basics');
  if (!panel || document.getElementById('native-app-version-card')) return;
  const project = 'dominionapp-45bfa';
  const bucket = project + '.firebasestorage.app';
  const manifestUrl = 'https://firebasestorage.googleapis.com/v0/b/' + bucket + '/o/updates%2Ftest%2Fmanifest.json?alt=media';

  function usableToken(token) {
    return typeof token === 'string' && token.length <= 16384 && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(token);
  }

  function updateSession() {
    const app = nativeTestSessionApp();
    const user = app?.auth().currentUser;
    if (!user || app.options.projectId !== project || app.options.storageBucket !== bucket ||
        appCheckProviders.get(app) !== true) return null;
    return {app, user, epoch: discretionSessionEpoch};
  }

  function sessionIsCurrent(session) {
    const current = updateSession();
    return !!current && current.app === session.app && current.user === session.user && current.epoch === session.epoch;
  }

  let download = null;
  Object.defineProperty(window, 'dominionUpdateSessionCurrent', {
    value: id => !!download && download.id === id && sessionIsCurrent(download.session)
  });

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
  const notes = document.createElement('div');
  notes.className = 'text-xs text-slate-300 space-y-1';
  notes.hidden = true;
  const install = document.createElement('button');
  install.className = 'px-5 py-2.5 rounded-xl gold-gradient font-semibold text-xs';
  install.textContent = 'Update herunterladen und installieren';
  install.hidden = true;
  let pending = null;
  let updateNews = null;
  let renderedNews = null;
  function renderUpdateNotes(forceNeutral = false) {
    if (!updateNews || !sessionIsCurrent(updateNews.session)) {
      updateNews = null;
      renderedNews = null;
      notes.replaceChildren();
      notes.hidden = true;
      return;
    }
    const regular = !forceNeutral && typeof updateNewsAllowsRegularText === 'function' &&
      updateNewsAllowsRegularText();
    if (renderedNews?.news === updateNews && renderedNews.regular === regular) return;
    renderedNews = {news: updateNews, regular};
    const {manifest} = updateNews;
    const source = regular ? manifest.regularReleaseNotes ?? manifest.releaseNotes : manifest.neutralReleaseNotes;
    const lines = Array.isArray(source)
      ? source.filter(line => typeof line === 'string' && line.trim()).slice(0,30).map(line => line.slice(0,500))
      : [];
    const label = document.createElement('p');
    label.className = 'font-semibold';
    label.textContent = (lines.length ? 'Neuerungen in ' : 'Versionshinweis zu ') + manifest.versionName;
    notes.replaceChildren(label);
    if (lines.length) {
      const list = document.createElement('ul');
      list.className = 'list-disc pl-5 space-y-1';
      for (const line of lines) {
        const li = document.createElement('li');
        li.textContent = line;
        list.append(li);
      }
      notes.append(list);
    }
    notes.hidden = false;
  }
  window.addEventListener?.('dominion-update-news-change', event => renderUpdateNotes(event.detail?.forceNeutral));
  card.append(heading, status, button, updateStatus, notes, install);
  let installed = null;
  button.addEventListener('click', async () => {
    button.disabled = true;
    pending = null;
    install.hidden = true;
    updateNews = null;
    renderUpdateNotes();
    updateStatus.textContent = 'Update-Status wird geprüft …';
    let stage = 'D2: Firebase-Sitzung';
    let httpStatus = null;
    try {
      const session = updateSession();
      if (!session) throw new Error('No verified TEST session');
      stage = 'D3: Anmeldetoken';
      const token = await session.user.getIdToken();
      if (!usableToken(token) || !sessionIsCurrent(session)) throw new Error('Session changed');
      stage = 'App Check: TEST-App konnte nicht bestätigt werden';
      const check = await session.app.appCheck().getToken(true);
      if (!usableToken(check?.token) ||
          nativeAppCheckExpiresAt <= Date.now() + 30000) throw new Error('Native attestation unavailable');
      if (!sessionIsCurrent(session)) {
        stage = 'D2: Firebase-Sitzung geändert';
        throw new Error('Session changed');
      }
      stage = 'D4: Storage-Netzwerkzugriff';
      const response = await cap.Plugins.CapacitorHttp.get({
        url: manifestUrl,
        headers: { Authorization: 'Firebase ' + token, 'X-Firebase-AppCheck': check.token, 'Cache-Control': 'no-cache' },
        disableRedirects: true, connectTimeout: 10000, readTimeout: 10000, responseType: 'json'
      });
      httpStatus = response.status;
      stage = 'D5: Storage-HTTP-Antwort';
      if (response.status !== 200) throw new Error('HTTP error');
      stage = 'D6: Manifest lesen';
      const manifest = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
      if (!sessionIsCurrent(session)) {
        stage = 'D2: Firebase-Sitzung geändert';
        throw new Error('Session changed');
      }
      stage = 'D7: Manifest validieren';
      if (manifest.schemaVersion !== 1 || manifest.channel !== 'test' || manifest.packageName !== installed.packageName || !Number.isSafeInteger(manifest.versionCode) || manifest.versionCode < 1 || typeof manifest.available !== 'boolean') throw new Error('Invalid manifest');
      if (!manifest.available || manifest.versionCode <= installed.versionCode) {
        updateStatus.textContent = 'Versionsabfrage erfolgreich. Kein freigegebenes neueres Update.';
        return;
      }
      if (!/^[a-f0-9]{64}$/.test(manifest.sha256 || '') || manifest.versionCode > 2147483647 ||
          typeof manifest.versionName !== 'string' || !/^\d+\.\d+(\.\d+)?$/.test(manifest.versionName)) throw new Error('Invalid release');
      updateStatus.textContent = 'Update ' + manifest.versionName + ' verfügbar.';
      pending = {session, manifest};
      updateNews = pending;
      renderUpdateNotes();
      install.hidden = false;
    } catch (e) {
      updateStatus.textContent = 'Update-Vorgang fehlgeschlagen (' + stage + (httpStatus === null ? '' : ', HTTP ' + httpStatus) + ').';
    } finally { button.disabled = false; }
  });
  install.addEventListener('click', async () => {
    if (!pending || install.disabled || button.disabled) return;
    const {session, manifest} = pending;
    if (!sessionIsCurrent(session)) {
      pending = null;
      install.hidden = true;
      updateNews = null;
      renderUpdateNotes();
      updateStatus.textContent = 'Sitzung geändert. Bitte erneut auf Updates prüfen.';
      return;
    }
    install.disabled = true;
    button.disabled = true;
    try {
      const freshToken = await session.user.getIdToken();
      if (!usableToken(freshToken) || !sessionIsCurrent(session)) throw new Error('Session changed');
      const id = crypto.randomUUID();
      download = {id, session};
      updateStatus.textContent = 'APK wird heruntergeladen und geprüft …';
      const result = await cap.Plugins.DominionUpdate.installUpdate({
        token: freshToken, sessionId: id, sha256: manifest.sha256,
        versionCode: manifest.versionCode, versionName: manifest.versionName
      });
      updateStatus.textContent = result.permissionRequired
        ? 'Bitte Installation aus dieser Quelle erlauben, zurückkehren und erneut auf Updates prüfen.'
        : 'APK geprüft. Bitte Installation im Android-Dialog bestätigen.';
    } catch (e) {
      if (e?.code === 'UPDATE_APP_CHECK') {
        updateStatus.textContent = 'Die TEST-App konnte für den Download nicht bestätigt werden. Bitte erneut auf Updates prüfen.';
      } else if (e?.code === 'UPDATE_VERSION_NAME') {
        updateStatus.textContent = 'Installation abgebrochen. Der Versionsname der APK weicht von den Updateinformationen ab.';
      } else {
        updateStatus.textContent = 'Update konnte nicht vorbereitet werden. Bitte erneut auf Updates prüfen.';
      }
    } finally {
      download = null;
      pending = null;
      install.hidden = true;
      install.disabled = false;
      button.disabled = false;
    }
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
