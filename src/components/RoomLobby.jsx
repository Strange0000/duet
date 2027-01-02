import { ListenerAvatar, ListenerDot } from './ListenerProfile';
import React, { useState } from 'react';
import { Copy, Crown, Mic, MicOff, Share2, UserRound, Volume2 } from 'lucide-react';
import RoomSwitch from './RoomSwitch';

const SOURCE_LABELS = {
  youtube: 'YouTube',
  jiosaavn: 'JioSaavn',
  saavn: 'JioSaavn',
  audius: 'Audius',
  upload: 'Upload',
  uploaded: 'Upload',
  audio: 'Audio Only (Spotify)',
  local: 'Sync test',
  spotify: 'Audio Only (Spotify)',
};

// Humanize any source we do not have a label for instead of showing the
// raw server token (e.g. "jio_saavn" / "uploaded-file").
export function sourceLabel(source) {
  if (!source) return 'YouTube';
  const key = String(source).trim().toLowerCase();
  if (SOURCE_LABELS[key]) return SOURCE_LABELS[key];
  const words = key.replace(/[-_]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'YouTube';
}

export default function RoomLobby({
  participants,
  onEditProfile,
  pendingJoins,
  canManage,
  approvalRequired,
  onApprovalChange,
  respondingToJoin,
  onRespondToJoin,
  onSwitchDemoSource,
  onSelectHost,
  djId,
  onSelectDj,
  onTakeBackDj,
  onKickParticipant,
  invite,
}) {
  // Remove = kick + ban, so it needs an explicit confirmation naming
  // the person — never an instant ban on one tap.
  const [confirmRemove, setConfirmRemove] = useState(null);
  // Per-profile voice volume: saved on this device per person, applied
  // to their voice track (VoiceAudio listens for the event).
  const [profileVolumes, setProfileVolumes] = useState(() => {
    try { return JSON.parse(localStorage.getItem('duet_profile_volumes') || '{}'); } catch { return {}; }
  });
  function setProfileVolume(participant, value) {
    const key = participant.username || participant.name || participant.id;
    const next = { ...profileVolumes, [key]: value };
    setProfileVolumes(next);
    try { localStorage.setItem('duet_profile_volumes', JSON.stringify(next)); } catch { /* ignore */ }
    window.dispatchEvent(new CustomEvent('duet:profile-volume', { detail: { key, value } }));
  }
  return (
    <div className="room-lobby">

      {invite && (
        <section className="room-lobby-invite-section" aria-labelledby="room-lobby-invite">
          <div className="room-lobby-heading">
            <h3 id="room-lobby-invite">Invite listeners</h3>
          </div>
          <div className="room-lobby-share">
            <button className="room-button" type="button" onClick={invite.onCopyCode}>
              <Copy size={16} aria-hidden="true" />
              <span>{invite.copiedCode ? 'Code copied' : invite.code}</span>
            </button>
            <button className="room-button" type="button" onClick={invite.onShareLink}>
              <Share2 size={16} aria-hidden="true" />
              <span>Share invite</span>
            </button>
          </div>
        </section>
      )}
      {invite && (
        <section className="room-lobby-waiting-section" aria-labelledby="room-lobby-waiting">
          <div className="room-lobby-heading">
            <h3 id="room-lobby-waiting">Waiting to join</h3>
            <span role="status">{pendingJoins.length} waiting</span>
          </div>
          {canManage && (
            <RoomSwitch checked={approvalRequired} onChange={onApprovalChange} className="room-lobby-approval">
              Require approval to join
            </RoomSwitch>
          )}
          {pendingJoins.length === 0 ? (
            <p className="room-lobby-muted">
              {approvalRequired ? 'No one is waiting in the lobby.' : 'Guests join automatically while approval is off.'}
            </p>
          ) : (
            <ul className="room-lobby-list">
              {pendingJoins.map((request) => (
                <li key={request.id} className="room-lobby-request">
                  <div>
                    <p>{request.name}</p>
                    <span>{sourceLabel(request.source)}</span>
                  </div>
                  {canManage && (
                    <div className="room-lobby-actions">
                      <button
                        type="button"
                        disabled={respondingToJoin}
                        onClick={() => onRespondToJoin(request.id, false)}
                      >
                        Decline
                      </button>
                      <button
                        type="button"
                        data-tone="primary"
                        disabled={respondingToJoin}
                        onClick={() => onRespondToJoin(request.id, true)}
                      >
                        Accept
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="room-lobby-people-section" aria-labelledby="room-lobby-participants">
        <div className="room-lobby-heading">
          <h3 id="room-lobby-participants">In this room</h3>
          {onTakeBackDj && <button type="button" className="room-button min-h-12" onClick={onTakeBackDj}>Take back DJ</button>}
        </div>
        <ul className="room-lobby-list">
          {participants.map((participant) => (
            <li key={participant.id} className="room-lobby-person" data-speaking={Boolean(participant.speaking)}>
              {onSelectHost && participant.canTransferHost ? (
                <button
                  type="button"
                  className="room-button room-lobby-avatar"
                  aria-label={`Make ${participant.name} host`}
                  title={`Make ${participant.name} host`}
                  onClick={() => onSelectHost(participant.id)}
                >
                  {participant.avatar ? <ListenerAvatar avatar={participant.avatar} /> : <UserRound size={18} aria-hidden="true" />}
                </button>
              ) : (
                <span className="room-lobby-avatar">
                  {participant.avatar ? <ListenerAvatar avatar={participant.avatar} /> : <UserRound size={18} aria-hidden="true" />}
                </span>
              )}
              <div>
                <p>
                  <ListenerDot color={participant.color} />
                  {participant.isSelf && onEditProfile ? (
                    <button type="button" className="room-member-name" onClick={onEditProfile}>{participant.name} (you)</button>
                  ) : <>{participant.name} {participant.isSelf && <span>(you)</span>}</>}
                  <span className="room-lobby-mic" role="img" aria-label={participant.micOn ? 'Mic on' : 'Mic off'}>
                    {participant.micOn ? <Mic size={15} aria-hidden="true" /> : <MicOff size={15} aria-hidden="true" />}
                  </span>
                </p>
                <span>
                  {participant.role === 'host' ? 'Host' : 'Guest'} · {sourceLabel(participant.source)}
                </span>
                <div className="room-lobby-status-line">
                  <span className="room-lobby-presence" data-connected={participant.connected}>
                {participant.connected ? 'Connected' : 'Reconnecting'}
              </span>
                {/* Reserved-width slot: the row never shifts when
                    speaking starts or stops. */}
                <span className="room-lobby-speaking" data-speaking={Boolean(participant.speaking)}
                  role={participant.speaking ? 'status' : undefined}
                  aria-label={participant.speaking ? `${participant.name} is speaking` : undefined}>
                  <i aria-hidden="true" />{participant.speaking ? 'Speaking' : ''}
                </span>
                {/* Only a real DJ is labelled DJ. With no DJ set the host
                    is just "Host" (above), not "👑 DJ". */}
                {djId && participant.id === djId && (
                  <span><Crown size={13} className="inline-block" aria-hidden="true" /> DJ</span>
                )}
                </div>
                {participant.detail && <span>{participant.detail}</span>}
                {!participant.isSelf && (
                  <label className="room-lobby-volume">
                    <Volume2 size={15} aria-hidden="true" />
                    <span>Voice</span>
                    <input type="range" min="0" max="100" step="1"
                      aria-label={`Voice volume for ${participant.name}`}
                      value={Math.round((profileVolumes[participant.username || participant.name || participant.id] ?? 1) * 100)}
                      onChange={(event) => setProfileVolume(participant, Number(event.target.value) / 100)} />
                    <output>{Math.round((profileVolumes[participant.username || participant.name || participant.id] ?? 1) * 100)}%</output>
                  </label>
                )}
                {onSelectDj && !participant.isSelf && participant.connected && participant.id !== djId && (
                  <button type="button" className="room-button min-h-12" aria-label={`Make DJ: ${participant.name}`}
                    onClick={() => onSelectDj(participant.id)}>
                    Make DJ
                  </button>
                )}
                {onKickParticipant && !participant.isSelf && participant.role !== 'host' && (
                  <button type="button" className="room-button min-h-12" aria-label={`Remove ${participant.name}`}
                    onClick={() => setConfirmRemove(participant)}>
                    Remove
                  </button>
                )}
              </div>

            </li>
          ))}
        </ul>
        {participants.length === 1 && (
          <p className="room-lobby-muted">Waiting for your partner.</p>
        )}
        {onSwitchDemoSource && (
          <button className="room-lobby-demo-source" type="button" onClick={onSwitchDemoSource}>
            Switch partner source
          </button>
        )}
      </section>

      {confirmRemove && (
        <div className="room-lobby-confirm" role="alertdialog" aria-modal="true"
          aria-labelledby="room-lobby-remove-title" aria-describedby="room-lobby-remove-desc">
          <h3 id="room-lobby-remove-title">Remove {confirmRemove.name}?</h3>
          <p id="room-lobby-remove-desc">
            {confirmRemove.name} will be removed from this room and banned from rejoining it.
          </p>
          <div className="room-lobby-actions">
            <button type="button" className="room-button min-h-12" autoFocus
              onClick={() => setConfirmRemove(null)}>
              Cancel
            </button>
            <button type="button" className="room-button min-h-12" data-tone="danger"
              aria-label={`Remove and ban ${confirmRemove.name}`}
              onClick={() => { const id = confirmRemove.id; setConfirmRemove(null); onKickParticipant?.(id); }}>
              Remove &amp; ban
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
