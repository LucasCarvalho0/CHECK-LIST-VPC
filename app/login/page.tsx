'use client';
import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import { ApiError } from '@/services/api';
import { Alert, Btn, Card, Field } from '@/components/ui';

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);

    // Tentativa com retry automático transparente (caso o banco de dados esteja acordando de suspensão)
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await login(username, password);
        router.replace('/');
        return;
      } catch (err: any) {
        const isAuthError = err instanceof ApiError && (err.status === 401 || err.status === 429);

        // Se a senha estiver errada ou atingiu limite de tentativas, para imediatamente e exibe a mensagem correta
        if (isAuthError) {
          setError(err.message || 'Usuário ou senha inválidos.');
          setBusy(false);
          return;
        }

        // Se for a última tentativa, exibe erro de conexão amigável
        if (attempt === maxAttempts) {
          setError('Erro de conexão. Verifique sua internet e tente novamente.');
          setBusy(false);
          return;
        }

        // Se falhou por timeout / cold start do servidor, aguarda 1.5s enquanto o servidor termina de ligar e tenta novamente de forma automática
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }
    setBusy(false);
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm">
        <h1 className="mb-1 text-lg font-bold">Checklist de Instalação Multimídia Nissan</h1>
        <p className="mb-4 text-sm text-slate-500">Acesso restrito a usuários internos.</p>
        <form onSubmit={submit} className="space-y-3">
          <Field label="Usuário"><input autoFocus autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
          <Field label="Senha">
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pr-10"
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                aria-pressed={showPassword}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-nissan"
              >
                {showPassword ? (
                  <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12Z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                ) : (
                  <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
                    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                    <line x1="1" y1="1" x2="23" y2="23" />
                  </svg>
                )}
              </button>
            </div>
          </Field>
          {error && <Alert type="err">{error}</Alert>}
          <Btn variant="primary" className="w-full" disabled={busy || !username || !password}>{busy ? 'Entrando...' : 'Entrar'}</Btn>
        </form>
      </Card>
    </main>
  );
}
