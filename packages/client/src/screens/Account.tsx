// Accounts. Everyone starts as a guest whose rating lives with this browser; making an account
// puts a sign-in name and a password on that same rating, so it can be reached from anywhere.
import { type FormEvent, useState } from "react";
import type { Send, Session } from "../state.ts";

function Field(props: {
  label: string;
  value: string;
  onChange(value: string): void;
  type?: string;
  autoComplete: string;
  hint?: string;
}) {
  return (
    <label>
      {props.label}
      <input
        type={props.type ?? "text"}
        value={props.value}
        autoComplete={props.autoComplete}
        autoCapitalize="none"
        spellCheck={false}
        maxLength={200}
        onChange={(e) => props.onChange(e.target.value)}
      />
      {props.hint && <span className="small muted">{props.hint}</span>}
    </label>
  );
}

export function Account({ session, send }: { session: Session; send: Send }) {
  const profile = session.profile;
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loginName, setLoginName] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [name, setName] = useState("");
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const submit = (action: () => void) => (event: FormEvent) => {
    event.preventDefault();
    action();
  };

  if (session.status === "offline" || !profile) {
    return (
      <div className="page">
        <h1>Account</h1>
        <p className="muted">
          Accounts and ratings need the game server. In practice mode nothing is kept.
        </p>
      </div>
    );
  }

  const rename = (
    <form
      className="card"
      onSubmit={submit(() => {
        send({ type: "rename", name });
        setName("");
      })}
    >
      <h2>Display name</h2>
      <p className="small muted">
        Shown at tables and on the leaderboard. Now: <b>{profile.name}</b>
      </p>
      <Field label="New display name" value={name} onChange={setName} autoComplete="nickname" />
      <button type="submit" className="btn" disabled={name.trim().length === 0}>
        Change name
      </button>
    </form>
  );

  if (profile.username) {
    return (
      <div className="page">
        <h1>Account</h1>
        <p data-testid="signed-in">
          Signed in as <b>{profile.username}</b> · rating {profile.rating} · {profile.games} rated{" "}
          {profile.games === 1 ? "match" : "matches"}
        </p>
        <div className="cols">
          <div className="main" style={{ display: "grid", gap: 16 }}>
            {rename}
            <form
              className="card"
              onSubmit={submit(() => {
                send({ type: "set_password", current, next });
                setCurrent("");
                setNext("");
              })}
            >
              <h2>Password</h2>
              <Field
                label="Current password"
                type="password"
                value={current}
                onChange={setCurrent}
                autoComplete="current-password"
              />
              <Field
                label="New password"
                type="password"
                value={next}
                onChange={setNext}
                autoComplete="new-password"
                hint="At least 8 characters. Other devices are signed out."
              />
              <button type="submit" className="btn" disabled={!current || next.length < 8}>
                Change password
              </button>
            </form>
          </div>
          <div className="side">
            <section className="card">
              <h2>Sign out</h2>
              <p className="small muted">
                This browser goes back to a new guest. Your account keeps its rating and matches.
              </p>
              <button type="button" className="btn" onClick={() => send({ type: "logout" })}>
                Sign out
              </button>
            </section>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <h1>Account</h1>
      <p>
        You are playing as a guest: <b>{profile.name}</b>, rating {profile.rating}. The rating lives
        in this browser only until you make an account.
      </p>
      <div className="cols">
        <form
          className="card main"
          onSubmit={submit(() => {
            send({ type: "register", username, password });
            setPassword("");
          })}
        >
          <h2>Make an account</h2>
          <p className="small muted">
            Keeps the rating and matches you have now, and lets you sign in from another device.
          </p>
          <Field
            label="Sign-in name"
            value={username}
            onChange={setUsername}
            autoComplete="username"
            hint="3 to 20 letters, digits or underscores. Only you see it."
          />
          <Field
            label="Password"
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            hint="At least 8 characters. There is no e-mail reset, so keep it somewhere."
          />
          <button
            type="submit"
            className="btn buy"
            disabled={username.trim().length < 3 || password.length < 8}
          >
            Make the account
          </button>
        </form>
        <div className="side" style={{ display: "grid", gap: 16 }}>
          <form
            className="card"
            onSubmit={submit(() => {
              send({ type: "login", username: loginName, password: loginPassword });
              setLoginPassword("");
            })}
          >
            <h2>Sign in</h2>
            <Field
              label="Your sign-in name"
              value={loginName}
              onChange={setLoginName}
              autoComplete="username"
            />
            <Field
              label="Your password"
              type="password"
              value={loginPassword}
              onChange={setLoginPassword}
              autoComplete="current-password"
            />
            <button type="submit" className="btn" disabled={!loginName || !loginPassword}>
              Sign in
            </button>
          </form>
          {rename}
        </div>
      </div>
    </div>
  );
}
