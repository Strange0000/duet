import React from 'react';

// Reserve space for the list only during a genuine cold miss. No fake threads.
export function InboxPlaceholder() {
  return <div className="social-inbox-pane" role="status" aria-busy="true" aria-label="Opening messages">
    {[0,1,2,3].map(index => <div key={index} aria-hidden="true"
      style={{ display:'flex', gap:12, padding:16, opacity:0.12 }}>
      <span style={{ width:40, height:40, borderRadius:'50%', background:'currentColor' }} />
      <div style={{ flex:1 }}>
        <div style={{ width:'35%', height:12, borderRadius:6, background:'currentColor' }} />
        <div style={{ marginTop:9, width:index % 2 ? '60%' : '80%', height:10, borderRadius:6, background:'currentColor' }} />
      </div>
    </div>)}
  </div>;
}
