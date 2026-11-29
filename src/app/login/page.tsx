"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { createSupabaseBrowserClient } from "../../lib/supabase/client";

type Mode = "login" | "signup";

function authErrorMessage(error: { code?: string; message?: string }, mode: Mode) {
  if (mode === "login") return "Nieprawidłowy e-mail lub hasło.";
  if (error.code === "user_already_exists" || error.code === "email_exists" || /already registered|already exists/i.test(error.message ?? "")) {
    return "Konto z tym adresem e-mail już istnieje.";
  }
  if (error.code === "weak_password" || /password.*(short|characters|length)/i.test(error.message ?? "")) {
    return "Hasło musi mieć co najmniej 8 znaków.";
  }
  return "Nie udało się utworzyć konta. Sprawdź dane i spróbuj ponownie.";
}

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("error") === "oauth") {
      setError("Logowanie przez Google nie powiodło się lub zostało anulowane. Spróbuj ponownie.");
    }
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password.length < 8) {
      setError("Hasło musi mieć co najmniej 8 znaków.");
      return;
    }
    setPending(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const result = mode === "login"
        ? await supabase.auth.signInWithPassword({ email: email.trim(), password })
        : await supabase.auth.signUp({ email: email.trim(), password });

      if (result.error) {
        setError(authErrorMessage(result.error, mode));
        return;
      }
      if (!result.data.session) {
        setError("Konto utworzono. Zaloguj się, aby przejść do czatu.");
        setMode("login");
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setError("Nie udało się połączyć z usługą logowania. Sprawdź konfigurację i spróbuj ponownie.");
    } finally {
      setPending(false);
    }
  }

  async function signInWithGoogle() {
    setError("");
    setPending(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: new URL("/auth/callback", window.location.origin).toString() },
      });
      if (oauthError) setError("Nie udało się rozpocząć logowania przez Google. Spróbuj ponownie.");
    } catch {
      setError("Nie udało się połączyć z usługą logowania. Sprawdź konfigurację i spróbuj ponownie.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-card">
        <h1>Wpisz dane logowania</h1>
        <div className="login-tabs" role="tablist" aria-label="Logowanie lub rejestracja">
          <button type="button" role="tab" aria-selected={mode === "login"} className={mode === "login" ? "active" : ""} onClick={() => { setMode("login"); setError(""); }}>
            Zaloguj się
          </button>
          <button type="button" role="tab" aria-selected={mode === "signup"} className={mode === "signup" ? "active" : ""} onClick={() => { setMode("signup"); setError(""); }}>
            Załóż konto
          </button>
        </div>
        <form className="login-form" onSubmit={submit}>
          <label htmlFor="auth-email">E-mail</label>
          <input id="auth-email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} disabled={pending} />
          <label htmlFor="auth-password">Hasło</label>
          <input id="auth-password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={8} required value={password} onChange={(event) => setPassword(event.target.value)} disabled={pending} />
          {mode === "signup" && <small>Hasło musi mieć co najmniej 8 znaków.</small>}
          <button type="submit" disabled={pending || password.length < 8}>
            {pending ? "Chwila…" : mode === "login" ? "Zaloguj się" : "Załóż konto"}
          </button>
        </form>
        <button type="button" className="login-google-button" onClick={signInWithGoogle} disabled={pending}>
          {pending ? "Chwila…" : "Zaloguj się przez Google"}
        </button>
        {error && <p className="error" role="alert">{error}</p>}
      </section>
    </main>
  );
}
