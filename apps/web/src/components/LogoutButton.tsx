"use client";

export function LogoutButton() {
  return (
    <form action="/api/auth/logout" method="POST">
      <button
        type="submit"
        className="btn btn-secondary btn-sm"
      >
        Sign out
      </button>
    </form>
  );
}
