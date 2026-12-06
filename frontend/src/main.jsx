import { createRoot } from 'react-dom/client';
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
  const RouteComponent = privateRoute
    ? (localErp ? (await import('./PrivateApp.jsx')).PrivateApp : (await import('./PublicWorkspace.jsx')).PublicWorkspace)
    : (await import('./PublicSite.jsx')).PublicSite;
  const element = privateRoute
    ? <RouteComponent />
    : <RouteComponent path={path} localErp={localErp} />;
  const root = import.meta.hot?.data.root ?? createRoot(rootElement);
  root.render(element);
  if (import.meta.hot) import.meta.hot.dispose((data) => { data.root = root; });
}

void start();
