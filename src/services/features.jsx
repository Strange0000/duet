import React, { createContext, useContext, useEffect, useState } from 'react';
import { API_URL } from './apiClient';

const FeatureContext = createContext({});

export function FeatureProvider({ children }) {
  const [features, setFeatures] = useState({});
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function refresh() {
      if (pending) return;
      pending = true;
      try {
        const url = API_URL + '/api/features';
        window.duetFeaturesStarted = true;
        const early = window.duetFeatureLoad;
        delete window.duetFeatureLoad;
        const started = early?.url === url ? await early.response : null;
        if (controller.signal.aborted) return;
        const response = started || await fetch(url, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) return;
        const payload = await response.json();
        if (!controller.signal.aborted && payload.features) setFeatures(previous => {
          const next = payload.features;
          return Object.keys(previous).length === Object.keys(next).length &&
            Object.keys(next).every(key => previous[key] === next[key]) ? previous : next;
        });
      } catch { /* The server still enforces settings when this request fails. */ }
      finally { pending = false; }
    }
    refresh();
    const timer = window.setInterval(() => { if (!document.hidden) refresh(); }, 30000);
    window.addEventListener('focus', refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  return <FeatureContext.Provider value={features}>{children}</FeatureContext.Provider>;
}

export function useDestinationEnabled() {
  const features = useContext(FeatureContext);
  const routes = { '/community': 'community', '/friends': 'friends', '/messages': 'messages', '/live': 'live', '/tracks': 'tracks', '/history': 'history', '/recap': 'recap' };
  return path => features[routes[path]] !== false;
}

export function useFeature(key) {
  return useContext(FeatureContext)[key] !== false;
}
