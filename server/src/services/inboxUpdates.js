// An event carries no message, profile or conversation data. The receiving
// client reloads its current view through the normal authorized HTTP route.
export function inboxUpdates(io, accounts, flags) {
  const inbox = io.of('/inbox');
  inbox.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    try {
      if (typeof token === 'string' && token.length <= 8192 && await flags.enabled('messages')) {
        const user = await accounts.authenticate(token);
        if (user?.id) {
          socket.data.viewer = user.id;
          return next();
        }
      }
    } catch { /* HTTP polling still works if a connection cannot be verified. */ }
    next(new Error('Inbox unavailable'));
  });
  inbox.on('connection', socket => {
    socket.join('listener:' + socket.data.viewer);
    // Bound the lifetime of even an idle subscription. Token rotation also
    // replaces the connection from the client.
    const timer = setTimeout(() => socket.disconnect(), 5 * 60_000);
    timer.unref?.();
    socket.once('disconnect', () => clearTimeout(timer));
  });
  return id => inbox.to('listener:' + id).emit('changed');
}
