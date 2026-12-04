import { APP_NAME, APP_ROUTES } from '../config/app';
import { design } from '../config/design-assets';
import { call, FamilySnapshot } from '../services/cloud';
import { platform as wx } from '../platform/runtime';
import { definePage } from '../platform/page-state';
import {getSession} from '../services/session';
import {isWechat} from '../platform/runtime';
import { logPerformanceEvent, performanceEvent } from '../services/performance';
export default function createController() {
const accountId=getSession()?.userId||'';

let generation = 0;
let disposed = false;
let initialPageLoad = true;

return definePage({
  data: {
    appName: APP_NAME,
    statusBarHeight: wx.getWindowInfo().statusBarHeight,
    assets: design.wardrobe,
    family: null as FamilySnapshot['family'],
    members: [] as FamilySnapshot['members'],
    accounts: [] as FamilySnapshot['accounts'],
    loading: false, ready: false, error: '',
  },
  onLoad() { disposed = false; return this.refresh(); },
  onShow() { return this.refresh(); },
  onHide() { generation++; this.setData({ loading: false }); },
  onUnload() { disposed = true; generation++; },
  async refresh() {
    if (disposed || this.data.loading || (!isWechat && (getSession()?.userId || '') !== accountId)) return;
    const timeInitialPage=initialPageLoad;
    initialPageLoad=false;
    const startedAt=Date.now();
    let status:'success'|'failure'='success';
    const request = ++generation;
    // The home shows public navigation; each destination validates its own data.
    this.setData({ loading: true, error: '' });
    try {
      const snapshot = await call<FamilySnapshot>('bootstrapUser', 'bootstrap');
      if (disposed || request !== generation || (!isWechat&&(getSession()?.userId||'')!==accountId)) return;
      this.setData({ family: snapshot.family, members: snapshot.members, accounts: snapshot.accounts, ready: true });
    } catch (error) {
      status='failure';
      if (!disposed && request === generation) this.setData({ error: error instanceof Error ? error.message : '暂时无法连接，请稍后重试' });
    } finally {
      if(timeInitialPage)logPerformanceEvent(performanceEvent('page','home',startedAt,status,{action:'bootstrap'}),import.meta.env.DEV);
      if (!disposed && request === generation) this.setData({ loading: false });
    }
  },
  openModule(url: string) {
    if (disposed || (!isWechat && (getSession()?.userId || '') !== accountId)) return;
    wx.navigateTo({ url: this.data.ready && !this.data.family ? APP_ROUTES.family : url });
  },
  openWardrobe() {
    this.openModule(APP_ROUTES.wardrobe);
  },
  openNotebook() {
    this.openModule(APP_ROUTES.notebook);
  },
  openRecipes() {
    this.openModule(APP_ROUTES.recipes);
  },
  openSpeech() {
    this.openModule(APP_ROUTES.speech);
  },
  openEnglish() {
    this.openModule(APP_ROUTES.english);
  },
  openFamily() { wx.navigateTo({ url: APP_ROUTES.family }); },
  viewPrivacy() {
    wx.openPrivacyContract({ fail: () => wx.showToast({ title: '暂时无法打开隐私指引', icon: 'none' }) });
  },
});

}
