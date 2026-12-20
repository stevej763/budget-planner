import { signOut, useAuthStore } from '../store/auth';
import { useMenu } from './ui';

/** Sign out and reload, which shows the sign-in page. */
export async function signOutAndReload() {
  await signOut().catch(() => undefined);
  location.reload();
}

/** The signed-in user's initial and name, opening a menu with Account and Sign out. */
export function UserMenu() {
  const me = useAuthStore((s) => s.me);
  const menu = useMenu();
  if (!me) return null;
  return (
    <>
      <button
        className="btn btn-quiet account-button"
        aria-label={`Account menu for ${me.username}`}
        aria-haspopup="menu"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          menu.open(r.left, r.bottom + 4, [
            { label: 'Account', onSelect: () => (location.hash = '#/settings') },
            { label: 'Sign out', onSelect: signOutAndReload },
          ]);
        }}
      >
        <span className="account-initial" aria-hidden="true">
          {me.username.charAt(0).toUpperCase()}
        </span>
        <span className="account-name">{me.username}</span>
      </button>
      {menu.element}
    </>
  );
}
