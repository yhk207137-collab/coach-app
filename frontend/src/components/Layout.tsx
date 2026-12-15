import { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import clsx from 'clsx';
import Sidebar from './Sidebar';
import Header from './Header';
import BottomNav from './BottomNav';

export default function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const fullWidth = useLocation().pathname === '/';

  return (
    <div className="flex h-screen overflow-hidden" style={{ background: 'linear-gradient(135deg, #f1f7f9 0%, #f4f5f7 50%, #f4f3f1 100%)' }}>
      {/* The side menu is for the computer; the phone has the bottom menu. */}
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="flex flex-col flex-1 overflow-hidden min-w-0">
        <Header />
        <main className="flex-1 overflow-y-auto px-4 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:p-8">
          <div className={clsx('mx-auto animate-fade-in', fullWidth ? 'max-w-none' : 'max-w-7xl')}>
            <Outlet />
          </div>
        </main>
      </div>
      <BottomNav />
    </div>
  );
}
