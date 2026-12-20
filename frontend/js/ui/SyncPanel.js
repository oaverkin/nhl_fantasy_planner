// ESPN sync block: the button, captions and the change report.
const REPORT_OPEN_MAX = 5;   // reports up to this many lines are shown unfolded
class SyncPanel {
  constructor(app) { this.app = app; }

  /** The "Обновить данные с ESPN" button: loads data through the server (python run.py). */
  onSyncButton() {
    if (this.app.live) { this.app.liveSync(false); return; }
    this.showError('сервер не отвечает. Запустите программу (python run.py) и откройте страницу по её адресу.');
  }

  setBusy(busy) {
    const btn = Html.byId('syncBtn');
    btn.disabled = busy;
    btn.textContent = busy ? 'Загружаю с ESPN…' : 'Обновить данные с ESPN';
  }

  showError(message) { Html.byId('synced').textContent = 'Не удалось обновить: ' + message; }

  /** The "Синхронизировано с ESPN …" caption after a successful refresh. */
  showSynced(ts) {
    const t = ts ? new Date(ts) : new Date();
    Html.byId('synced').textContent = 'Синхронизировано с ESPN ' + SyncPanel.formatTime(t);
  }

  /** Caption about the snapshot time, until the first sync. */
  showStoredTime(ts) {
    if (ts) Html.byId('synced').textContent = 'Данные с ESPN от ' + SyncPanel.formatTime(new Date(ts));
  }

  /** Caption about the plans file; red if writing failed. */
  showPlansInfo(text, bad) {
    const e = Html.byId('plansInfo');
    e.textContent = text;
    e.style.color = bad ? '#FF5555' : '';
  }

  static formatTime(t) {
    return t.toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  }

  /** Report of changes on the roster and on waivers. */
  showReport(report, auto) {
    const box = Html.byId('syncReport');
    if (report.size || !auto) {
      box.style.display = report.size ? 'block' : 'none';
      // a long report is folded into one line, a short one stays open
      box.innerHTML = report.size ? `<details${report.size <= REPORT_OPEN_MAX ? ' open' : ''}><summary><b>Изменения на ESPN с прошлого обновления</b> · ${report.size}</summary>` +
        [...report].join('<br>') + '</details>' : '';
    }
  }
}
