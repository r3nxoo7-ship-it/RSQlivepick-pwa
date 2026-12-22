"use client";

import { usePathname, useRouter } from "next/navigation";
import { Home, Radio, Filter, Clock } from "lucide-react";

const navItems = [
  { label: "Home", icon: Home, href: "/dashboard" },
  { label: "Live", icon: Radio, href: "/dashboard/live" },
  { label: "Filters", icon: Filter, href: "/dashboard/filters" },
  { label: "History", icon: Clock, href: "/dashboard/history" },
];

export default function BottomNavBar() {
  const pathname = usePathname();
  const router = useRouter();

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 bg-[#0b0f24] border-t border-accent-cyan/20 shadow-2xl flex justify-around items-stretch h-[calc(4rem+env(safe-area-inset-bottom))] pb-[env(safe-area-inset-bottom)] md:hidden">
      {navItems.map(({ label, icon: Icon, href }) => {
        const active = pathname === href || (href !== "/dashboard" && pathname.startsWith(href));
        return (
          <button
            key={label}
            onClick={() => router.push(href)}
            className={`flex flex-col items-center justify-center flex-1 h-full transition text-xs font-semibold ${active ? "text-accent-cyan" : "text-text-secondary"}`}
            aria-label={label}
          >
            <Icon className={`w-6 h-6 mb-1 ${active ? "stroke-2" : "stroke-1.5"}`} />
            {label}
          </button>
        );
      })}
    </nav>
  );
}
