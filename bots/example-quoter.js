// A small market maker, as a starting point for your own bot.
//
// It trusts its signal, quotes one lot each side around it, makes the quote wider when the
// signal is noisier, and leans its prices against the position it holds.
export default function createBot() {
  let estimate = 1; // what the bot thinks the answer is
  let width = 1.5; // ask / estimate, and estimate / bid

  return {
    onRound(info) {
      estimate = info.signal;
      width = Math.exp(0.8 * info.noise);
    },

    onTick(view) {
      // Requote every tick: pull everything, then post a fresh bid and ask.
      const lean = Math.exp(-0.05 * view.position);
      const commands = [{ kind: "cancelAll" }];
      if (view.position < 10) {
        commands.push({ kind: "place", side: "buy", price: (estimate * lean) / width, qty: 1 });
      }
      if (view.position > -10) {
        commands.push({ kind: "place", side: "sell", price: estimate * lean * width, qty: 1 });
      }
      return commands;
    },
  };
}
