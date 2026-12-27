// "Панель владельца": errors of the site and its users. Only for the site owner.
class OwnerSection extends OwnerBlocks {
  constructor(app) { super(app, 'owner'); }

  /** The section comes on screen. */
  open() { this.load(); }

  load() { return Promise.all([this.loadErrors(), this.loadUsers()]); }

  onClick(e) {
    const x = e.target.closest('[data-error]');
    if (!x) return;
    x.disabled = true;
    this.loadErrors(() => this.api.markOwnerError(+x.dataset.error, +x.dataset.last, !!x.dataset.fixed));
  }

  loadErrors(ask = () => this.api.fetchOwnerErrors()) {
    return this.block('errors', async current => {
      const { errors } = await ask();
      if (current()) Html.byId('errCount').textContent = errors.filter(x => !x.fixed).length || '';
      return SiteErrors.html(errors);
    });
  }

  loadUsers() {
    return this.block('users', async current => {
      const d = await this.api.fetchOwnerUsers();
      if (current()) Html.byId('userCount').textContent = SiteUsers.count(d);
      return SiteUsers.html(d);
    });
  }
}
