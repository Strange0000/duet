import { ListenerAvatar, ListenerDot } from './ListenerProfile';
import React from 'react';
import { Copy, Crown, Mic, MicOff, Share2, UserRound } from 'lucide-react';
import RoomSwitch from './RoomSwitch';

const SOURCE_LABELS = {
  youtube: 'YouTube',
  audio: 'Audio Only (Spotify)',
  local: 'Sync test',
  spotify: 'Audio Only (Spotify)',
};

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
  hostIsDj,
  onSelectDj,
  onTakeBackDj,
  onKickParticipant,
  invite,
}) {
  return (
    <div className="room-lobby">
      {invite && (
        <section aria-labelledby="room-lobby-waiting">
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
                    <span>{SOURCE_LABELS[request.source] || request.source}</span>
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

      <section aria-labelledby="room-lobby-participants">
        <div className="room-lobby-heading">
          <h3 id="room-lobby-participants">In this room</h3>
          {onTakeBackDj && <button type="button" className="room-button min-h-12" onClick={onTakeBackDj}>Take back DJ</button>}
        </div>
        <ul className="room-lobby-list">
          {participants.map((participant) => (
            <li key={participant.id} className="room-lobby-person">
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
                  {participant.role === 'host' ? 'Host' : 'Guest'} · {SOURCE_LABELS[participant.source] || participant.source}
                </span>
                <div className="room-lobby-status-line">
                  <span className="room-lobby-presence" data-connected={participant.connected}>
                {participant.connected ? 'Connected' : 'Reconnecting'}
              </span>
                {(participant.id === djId || (hostIsDj && participant.role === 'host')) && (
                  <span><Crown size={13} className="inline-block" aria-hidden="true" /> DJ</span>
                )}
                </div>
                {participant.detail && <span>{participant.detail}</span>}
                {onSelectDj && !participant.isSelf && participant.connected && participant.id !== djId && (
                  <button type="button" className="room-button min-h-12" aria-label={`Make DJ: ${participant.name}`}
                    onClick={() => onSelectDj(participant.id)}>
                    Make DJ
                  </button>
                )}
                {onKickParticipant && !participant.isSelf && participant.role !== 'host' && (
                  <button type="button" className="room-button min-h-12" aria-label={`Remove ${participant.name}`}
                    onClick={() => onKickParticipant(participant.id)}>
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

      {invite && (
        <section aria-labelledby="room-lobby-invite">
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
    </div>
  );
}
