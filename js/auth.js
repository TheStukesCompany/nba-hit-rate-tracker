const FAV_LS_KEY = 'ballUpTop.favorites.v1';
const DEMO_PRO_KEY = 'ballUpTop.demoPro.v1';

export class AuthClient {
  constructor() {
    this.config = {
      brand: 'Ball Up Top',
      supabaseUrl: '',
      supabaseAnonKey: '',
      stripeEnabled: false,
      proPrice: '$24/mo',
      pricing: { proMonthly: '$24/mo', proAnnual: '$149/season', sharpMonthly: '$49/mo', trialDays: 7 },
      affiliates: {
        draftkings: 'https://sportsbook.draftkings.com/',
        fanduel: 'https://sportsbook.fanduel.com/',
        prizepicks: 'https://app.prizepicks.com/',
        underdog: 'https://underdogfantasy.com/',
      },
      plausibleDomain: '',
      gaMeasurementId: '',
    };
    this.sb = null;
    this.user = null;
    this.accessToken = '';
    this.profile = null;
    this.favorites = new Set(this.loadLocalFavs());
    this.demoPro = localStorage.getItem(DEMO_PRO_KEY) === '1';
    this.onPasswordRecovery = null;
  }

  loadLocalFavs() {
    try { return JSON.parse(localStorage.getItem(FAV_LS_KEY)) || []; }
    catch { return []; }
  }

  saveLocalFavs() {
    localStorage.setItem(FAV_LS_KEY, JSON.stringify([...this.favorites]));
  }

  getAuthHeaders() {
    return this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {};
  }

  isPro() {
    if (this.profile?.plan === 'pro' || this.profile?.plan === 'sharp') return true;
    return !this.config.stripeEnabled && this.demoPro;
  }

  isSharp() {
    if (this.profile?.plan === 'sharp') return true;
    return !this.config.stripeEnabled && this.demoPro;
  }

  setDemoPro(enabled) {
    this.demoPro = Boolean(enabled);
    localStorage.setItem(DEMO_PRO_KEY, this.demoPro ? '1' : '0');
  }

  async init() {
    try {
      const res = await fetch('/api/config');
      if (res.ok) this.config = await res.json();
    } catch {
      // Static local server without Netlify Functions — guest mode
    }

    if (this.config.supabaseUrl && this.config.supabaseAnonKey && window.supabase?.createClient) {
      try {
        this.sb = window.supabase.createClient(this.config.supabaseUrl, this.config.supabaseAnonKey);
        this.sb.auth.onAuthStateChange((event, session) => {
          this.accessToken = session?.access_token || '';
          this.user = session?.user || null;
          if (event === 'PASSWORD_RECOVERY' && typeof this.onPasswordRecovery === 'function') {
            this.onPasswordRecovery();
          }
        });
        const { data } = await this.sb.auth.getSession();
        this.accessToken = data?.session?.access_token || '';
        this.user = data?.session?.user || null;
        if (this.user) await this.loadUserData();
      } catch (err) {
        console.warn('Supabase client init skipped:', err.message);
      }
    }
  }

  async loadUserData() {
    if (!this.sb || !this.user) return;
    const [profRes, favRes] = await Promise.all([
      this.sb.from('profiles').select('*').eq('id', this.user.id).maybeSingle(),
      this.sb.from('favorites').select('player').eq('user_id', this.user.id),
    ]);
    if (profRes.data) this.profile = profRes.data;
    if (favRes.data) {
      this.favorites = new Set(favRes.data.map((r) => r.player));
      this.saveLocalFavs();
    }
  }

  async signIn(email, password) {
    if (!this.sb) throw new Error('Supabase Auth is not configured yet.');
    const { data, error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    this.accessToken = data?.session?.access_token || '';
    this.user = data.user;
    await this.loadUserData();
  }

  async signUp(email, password) {
    if (!this.sb) throw new Error('Supabase Auth is not configured yet.');
    const { data, error } = await this.sb.auth.signUp({ email, password });
    if (error) throw error;
    this.accessToken = data?.session?.access_token || '';
    this.user = data.user;
    if (this.user) await this.loadUserData();
    return data;
  }

  async resetPassword(email) {
    if (!this.sb) throw new Error('Supabase Auth is not configured yet.');
    const { error } = await this.sb.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin,
    });
    if (error) throw error;
  }

  async updatePassword(newPassword) {
    if (!this.sb) throw new Error('Supabase Auth is not configured yet.');
    const { error } = await this.sb.auth.updateUser({ password: newPassword });
    if (error) throw error;
  }

  async signOut() {
    if (this.sb) await this.sb.auth.signOut();
    this.accessToken = '';
    this.user = null;
    this.profile = null;
  }

  async toggleFavorite(player) {
    const adding = !this.favorites.has(player);
    if (adding) this.favorites.add(player);
    else this.favorites.delete(player);
    this.saveLocalFavs();

    if (this.sb && this.user) {
      if (adding) {
        await this.sb.from('favorites').upsert({ user_id: this.user.id, player }, { onConflict: 'user_id,player' });
      } else {
        await this.sb.from('favorites').delete().eq('user_id', this.user.id).eq('player', player);
      }
    }
  }

  async startCheckout(tier = 'pro') {
    const res = await fetch('/api/create-checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: this.user?.email, userId: this.user?.id, tier }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Checkout unavailable');
    if (json.url) window.location.href = json.url;
  }

  async openPortal() {
    const res = await fetch('/api/create-portal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId: this.profile?.stripe_customer_id }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Billing portal unavailable');
    if (json.url) window.location.href = json.url;
  }
}
