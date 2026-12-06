export function SignInLayout({ children, action, status }) {
  return <main>
    <header>
      <div className="heading"><h1>KLU ST</h1>{action}</div>
      {status && <p className="session" role="status">{status}</p>}
    </header>
    {children}
  </main>;
}
