"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useEffect } from "react";
import {
  Bot, CalendarCheck, Database,
  Gauge, HandCoins, Inbox,
  Settings2, Users, Menu, X,
  ChevronRight, ChevronLeft,
} from "lucide-react";
import { LogoutButton } from "@/components/logout-button";

const NAV_ITEMS = [
  { label: "الرئيسية",  href: "/",         icon: Gauge },
  { label: "المحادثات", href: "/inbox",     icon: Inbox },
  { label: "العملاء",   href: "/leads",     icon: Users },
  { label: "الصفقات",   href: "/deals",     icon: HandCoins },
  { label: "المواعيد",  href: "/bookings",  icon: CalendarCheck },
  { label: "المعرفة",   href: "/knowledge", icon: Database },
  { label: "الإعدادات", href: "/settings",  icon: Settings2 },
];

const SIDEBAR_FULL = 232;
const SIDEBAR_MINI = 56;

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => { setDrawerOpen(false); }, [pathname]);
  useEffect(() => {
    document.body.style.overflow = drawerOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [drawerOpen]);

  const sidebarW = collapsed ? SIDEBAR_MINI : SIDEBAR_FULL;

  return (
    <div style={{ display: "flex", minHeight: "100vh", background: "var(--bg)" }}>

      {/* ══════════════════════════════
          DESKTOP SIDEBAR
      ══════════════════════════════ */}
      <aside
        id="desktop-sidebar"
        style={{
          width: sidebarW,
          minWidth: sidebarW,
          background: "#fff",
          borderLeft: "1px solid var(--border)",
          position: "sticky",
          top: 0,
          height: "100vh",
          overflowY: "auto",
          overflowX: "hidden",
          flexDirection: "column",
          transition: "width 200ms cubic-bezier(0.16,1,0.3,1), min-width 200ms cubic-bezier(0.16,1,0.3,1)",
        }}
      >
        {/* Brand */}
        <div style={{
          padding: collapsed ? "16px 10px 12px" : "18px 16px 14px",
          borderBottom: "1px solid var(--border)",
          display: "flex", alignItems: "center",
          justifyContent: collapsed ? "center" : "space-between",
          gap: 8, position: "relative",
          transition: "padding 200ms",
        }}>
          {!collapsed && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
              <span style={{
                width: 34, height: 34, borderRadius: 9, flexShrink: 0,
                background: "var(--accent)",
                display: "flex", alignItems: "center", justifyContent: "center",
                boxShadow: "0 2px 8px var(--accent-glow)",
              }}>
                <Bot size={16} color="#fff" strokeWidth={2.4} />
              </span>
              <div style={{ overflow: "hidden" }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-1)", lineHeight: 1.3, whiteSpace: "nowrap" }}>
                  مساعد المبيعات
                </div>
                <div style={{ fontSize: 11, color: "var(--text-3)", marginTop: 1, whiteSpace: "nowrap" }}>
                  حوّل المحادثات إلى صفقات
                </div>
              </div>
            </div>
          )}

          {collapsed && (
            <span style={{
              width: 34, height: 34, borderRadius: 9,
              background: "var(--accent)",
              display: "flex", alignItems: "center", justifyContent: "center",
              boxShadow: "0 2px 8px var(--accent-glow)",
            }}>
              <Bot size={16} color="#fff" strokeWidth={2.4} />
            </span>
          )}

          {/* Collapse toggle */}
          <button
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? "توسيع القائمة" : "تصغير القائمة"}
            style={{
              width: 24, height: 24, borderRadius: 6, flexShrink: 0,
              background: "var(--bg-3)", border: "1px solid var(--border)",
              display: "flex", alignItems: "center", justifyContent: "center",
              cursor: "pointer", transition: "background 130ms",
              position: collapsed ? "relative" : "absolute",
              left: collapsed ? "auto" : 10,
            }}
          >
            {collapsed
              ? <ChevronLeft size={13} style={{ color: "var(--text-3)" }} />
              : <ChevronRight size={13} style={{ color: "var(--text-3)" }} />
            }
          </button>
        </div>

        {/* Status pill — desktop only, expanded only */}
        {!collapsed && (
          <div style={{ padding: "8px 14px 0" }}>
            <div style={{
              display: "flex", alignItems: "center", gap: 6,
              padding: "5px 10px",
              background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 6,
            }}>
              <span style={{
                width: 6, height: 6, borderRadius: "50%", flexShrink: 0,
                background: "#22c55e", animation: "pulse-ring 2.5s infinite",
              }} />
              <span style={{ fontSize: 11, color: "#16a34a", fontWeight: 500, whiteSpace: "nowrap" }}>
                جاهز لاستقبال العملاء
              </span>
            </div>
          </div>
        )}

        {/* Nav */}
        <nav style={{
          flex: 1, padding: collapsed ? "10px 6px" : "10px",
          display: "flex", flexDirection: "column", gap: 2,
        }}>
          {!collapsed && (
            <div style={{
              fontSize: 10, fontWeight: 600, color: "var(--text-3)",
              letterSpacing: "0.08em", textTransform: "uppercase",
              padding: "0 8px", marginBottom: 4, marginTop: 4,
            }}>
              القائمة الرئيسية
            </div>
          )}

          {NAV_ITEMS.map((item) => {
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                title={collapsed ? item.label : undefined}
                style={{
                  display: "flex", alignItems: "center",
                  gap: collapsed ? 0 : 9,
                  padding: collapsed ? "9px 0" : "8px 10px",
                  justifyContent: collapsed ? "center" : "flex-start",
                  borderRadius: 7,
                  color: active ? "var(--accent)" : "var(--text-2)",
                  background: active ? "var(--accent-dim)" : "transparent",
                  fontSize: 13.5, fontWeight: active ? 600 : 400,
                  textDecoration: "none",
                  transition: "background 130ms, color 130ms",
                  position: "relative",
                }}
                onMouseEnter={(e) => {
                  if (!active) (e.currentTarget as HTMLElement).style.background = "var(--bg-3)";
                }}
                onMouseLeave={(e) => {
                  if (!active) (e.currentTarget as HTMLElement).style.background = "transparent";
                }}
              >
                {active && !collapsed && (
                  <span style={{
                    position: "absolute", right: 0, top: "50%",
                    transform: "translateY(-50%)",
                    width: 3, height: "60%", minHeight: 16,
                    background: "var(--accent)",
                    borderRadius: "2px 0 0 2px",
                  }} />
                )}
                <item.icon
                  size={collapsed ? 18 : 15}
                  strokeWidth={active ? 2.3 : 1.8}
                  style={{ flexShrink: 0, color: active ? "var(--accent)" : "var(--text-3)" }}
                />
                {!collapsed && item.label}
              </Link>
            );
          })}
        </nav>

        {/* Logout */}
        <div style={{
          padding: collapsed ? "12px 6px 16px" : "12px 10px 16px",
          borderTop: "1px solid var(--border)",
        }}>
          {collapsed ? (
            <div style={{ display: "flex", justifyContent: "center" }}>
              <LogoutButton />
            </div>
          ) : (
            <LogoutButton />
          )}
        </div>
      </aside>

      {/* ══════════════════════════════
          MOBILE TOP BAR
          يظهر فقط على الشاشات الصغيرة (lg:hidden)
      ══════════════════════════════ */}
      <div
        className="lg:hidden"
        style={{
          position: "fixed", top: 0, right: 0, left: 0, zIndex: 60,
          display: "flex", alignItems: "center", gap: 10,
          padding: "0 14px", height: 52,
          background: "rgba(255,255,255,0.97)",
          backdropFilter: "blur(14px)",
          borderBottom: "1px solid var(--border)",
          boxShadow: "0 1px 8px rgba(0,0,0,0.06)",
        }}
      >
        {/* زر فتح الـ Drawer */}
        <button
          onClick={() => setDrawerOpen((v) => !v)}
          style={{
            width: 34, height: 34, borderRadius: 8, flexShrink: 0,
            background: drawerOpen ? "var(--accent-dim)" : "var(--bg-3)",
            border: `1px solid ${drawerOpen ? "var(--accent)" : "var(--border)"}`,
            display: "flex", alignItems: "center", justifyContent: "center",
            cursor: "pointer", transition: "all 130ms",
          }}
        >
          {drawerOpen
            ? <X size={17} style={{ color: "var(--accent)" }} />
            : <Menu size={17} style={{ color: "var(--text-2)" }} />
          }
        </button>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{
            width: 28, height: 28, borderRadius: 7, background: "var(--accent)",
            display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
            boxShadow: "0 2px 8px var(--accent-glow)",
          }}>
            <Bot size={13} color="#fff" />
          </span>
          <span style={{ fontSize: 13.5, fontWeight: 700, color: "var(--text-1)" }}>مساعد المبيعات</span>
        </div>

        {/* Current page badge */}
        <div style={{ marginRight: "auto" }}>
          {(() => {
            const current = NAV_ITEMS.find((i) => i.href === pathname);
            return current ? (
              <span style={{
                fontSize: 12, fontWeight: 600, color: "var(--accent)",
                background: "var(--accent-dim)", border: "1px solid #bfdbfe",
                padding: "3px 10px", borderRadius: 20,
              }}>
                {current.label}
              </span>
            ) : null;
          })()}
        </div>
      </div>

      {/* ══════════════════════════════
          MOBILE DRAWER
          يفتح/يغلق بزر واحد فقط
      ══════════════════════════════ */}
      {drawerOpen && (
        <>
          {/* Overlay */}
          <div
            onClick={() => setDrawerOpen(false)}
            style={{
              position: "fixed", inset: 0, zIndex: 70,
              background: "rgba(0,0,0,0.45)",
              backdropFilter: "blur(2px)",
              animation: "fadeInOverlay 200ms ease",
            }}
          />

          {/* Drawer panel */}
          <div style={{
            position: "fixed", top: 0, right: 0, bottom: 0,
            width: 260, zIndex: 80,
            background: "#fff",
            borderLeft: "1px solid var(--border)",
            display: "flex", flexDirection: "column",
            boxShadow: "-4px 0 24px rgba(0,0,0,0.12)",
            animation: "slideInDrawer 220ms cubic-bezier(0.16,1,0.3,1)",
          }}>
            {/* Drawer header */}
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              padding: "14px 16px", borderBottom: "1px solid var(--border)",
              background: "var(--bg-3)",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                <span style={{
                  width: 32, height: 32, borderRadius: 8, background: "var(--accent)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  boxShadow: "0 2px 8px var(--accent-glow)",
                }}>
                  <Bot size={15} color="#fff" />
                </span>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-1)", lineHeight: 1.2 }}>مساعد المبيعات</div>
                  <div style={{ fontSize: 10.5, color: "var(--text-3)" }}>حوّل المحادثات إلى صفقات</div>
                </div>
              </div>
              <button
                onClick={() => setDrawerOpen(false)}
                style={{
                  width: 30, height: 30, borderRadius: 7,
                  background: "var(--surface)", border: "1px solid var(--border)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <X size={15} style={{ color: "var(--text-3)" }} />
              </button>
            </div>

            {/* Nav links */}
            <nav style={{ flex: 1, padding: "10px", overflowY: "auto" }}>
              <div style={{
                fontSize: 10, fontWeight: 600, color: "var(--text-3)",
                letterSpacing: "0.08em", textTransform: "uppercase",
                padding: "0 8px", marginBottom: 6, marginTop: 4,
              }}>
                القائمة الرئيسية
              </div>
              {NAV_ITEMS.map((item) => {
                const active = pathname === item.href;
                return (
                  <Link key={item.href} href={item.href} style={{
                    display: "flex", alignItems: "center", gap: 10,
                    padding: "10px 12px", borderRadius: 8, marginBottom: 2,
                    color: active ? "var(--accent)" : "var(--text-2)",
                    background: active ? "var(--accent-dim)" : "transparent",
                    fontSize: 14, fontWeight: active ? 600 : 400,
                    textDecoration: "none",
                    borderRight: active ? "3px solid var(--accent)" : "3px solid transparent",
                  }}>
                    <item.icon size={17} strokeWidth={active ? 2.3 : 1.8}
                      style={{ flexShrink: 0, color: active ? "var(--accent)" : "var(--text-3)" }} />
                    {item.label}
                  </Link>
                );
              })}
            </nav>

            {/* Drawer footer — status pill هنا فقط في الـ mobile */}
            <div style={{ padding: "12px 14px 16px", borderTop: "1px solid var(--border)" }}>
              <div style={{
                display: "flex", alignItems: "center", gap: 6,
                padding: "6px 10px", borderRadius: 7,
                background: "#f0fdf4", border: "1px solid #bbf7d0", marginBottom: 10,
              }}>
                <span style={{
                  width: 6, height: 6, borderRadius: "50%", background: "#22c55e",
                  flexShrink: 0, animation: "pulse-ring 2.5s infinite",
                }} />
                <span style={{ fontSize: 11.5, color: "#16a34a", fontWeight: 500 }}>جاهز لاستقبال العملاء</span>
              </div>
              <LogoutButton />
            </div>
          </div>
        </>
      )}

      {/* ══════════════════════════════
          MAIN CONTENT
          paddingTop فقط على mobile (lg:pt-0 يلغيها على desktop)
      ══════════════════════════════ */}
      <main
        className="lg:pt-0"
        style={{ flex: 1, minWidth: 0, paddingTop: 52 }}
      >
        <div style={{ padding: "clamp(12px, 2vw, 22px)" }}>
          {children}
        </div>
      </main>

      <style>{`
        @keyframes fadeInOverlay {
          from { opacity: 0; } to { opacity: 1; }
        }
        @keyframes slideInDrawer {
          from { transform: translateX(100%); opacity: 0.6; }
          to   { transform: translateX(0);    opacity: 1; }
        }
        #desktop-sidebar { display: none; }
        @media (min-width: 1024px) { #desktop-sidebar { display: flex; } }
      `}</style>
    </div>
  );
}
