import { createRoot } from 'react-dom/client';
import API from './api-contract.json';
import { api } from './api.mjs';
import { isPublicRoute } from './public-routes.mjs';
import './styles.css';

const rootElement = document.getElementById('root');

if (!rootElement) throw new Error('The application root element is missing.');

const path = window.location.pathname.replace(/\/+$/, '') || '/';
const privateRoute = path === '/app';
const localErp = import.meta.env.MODE !== 'render' && ['127.0.0.1', 'localhost'].includes(window.location.hostname);
if (privateRoute) {
  const robots = document.querySelector('meta[name="robots"]') ?? document.createElement('meta');
  robots.name = 'robots';
  robots.content = 'noindex, nofollow';
  document.head.append(robots);
}
if (!isPublicRoute(path) && !privateRoute) {
  document.title = 'Page not found · KLU ST';
}

async function start() {
  let hostedErp = false;
  if (privateRoute && import.meta.env.MODE === 'render' && window.location.protocol === 'https:') {
    try {
      const status = await api(API.status, { timeout: 10000 });
      hostedErp = status?.mode === 'relay' && status.api_version === API.version;
    } catch { /* Keep official ERP sign-in and record import available. */ }
  }
  const RouteComponent = privateRoute
    ? (localErp || hostedErp ? (await import('./PrivateApp.jsx')).PrivateApp : (await import('./PublicWorkspace.jsx')).PublicWorkspace)
    : (await import('./PublicSite.jsx')).PublicSite;
  const element = privateRoute
    ? <RouteComponent />
    : <RouteComponent path={path} />;
  const root = import.meta.hot?.data.root ?? createRoot(rootElement);
  root.render(element);
  if (import.meta.hot) import.meta.hot.dispose((data) => { data.root = root; });
}

void start();
