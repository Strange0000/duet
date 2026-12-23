import { createElement, lazy } from 'react';

// Calling import() alone still leaves React.lazy's first render suspended.
function page(load) {
  let resolved;
  let pending;
  const preload = () => pending ??= load().then(module => {
    resolved = module.default;
    return module;
  }).catch(error => { pending = null; throw error; });
  const Lazy = lazy(preload);
  const Page = props => createElement(resolved || Lazy, props);
  Page.preload = preload;
  return Page;
}

export const CommunityInbox = page(() => import('../components/CommunityInbox'));
export const CommunityPage = page(() => import('../components/CommunityPage'));
export const CommunityProfile = page(() => import('../components/CommunityProfile'));
