import { AlertTriangle, ArrowRight, CheckCircle2, Clock3, Globe2, Mail, Settings2, ShoppingBag, Sparkles, Truck } from "lucide-react";

export interface MaintenancePageProps {
  /** Optional address shown by the contact action. */
  supportEmail?: string;
  /** Optional label for the current workstream. */
  workstream?: string;
}

/**
 * Standalone maintenance/development landing page.
 *
 * This component intentionally has no routing or app-shell dependencies, so it
 * can be mounted from a route, feature flag, or alternate entry point without
 * changing the existing application files.
 */
export default function MaintenancePage({
  supportEmail = "halo@sadesa.id",
  workstream = "Penyempurnaan platform",
}: MaintenancePageProps) {
  const mailto = `mailto:${supportEmail}?subject=Pertanyaan%20tentang%20SaDesa`;

  return (
    <main
      style={styles.page}
      aria-labelledby="maintenance-title"
    >
      <div style={styles.backgroundGlow} aria-hidden="true" />

      <section style={styles.shell}>
        <header style={styles.header}>
          <a href="/" style={styles.brand} aria-label="SaDesa, kembali ke beranda">
            <span style={styles.brandMark} aria-hidden="true">
              <Globe2 size={22} strokeWidth={2.2} />
            </span>
            <span style={styles.brandName}>SaDesa</span>
          </a>
          <span style={styles.statusPill}>
            <span style={styles.statusDot} aria-hidden="true" />
            Mode pengembangan
          </span>
        </header>

        <div style={styles.content}>
          <div style={styles.iconWrap} aria-hidden="true">
            <Settings2 size={34} strokeWidth={1.8} />
            <Sparkles size={17} strokeWidth={2} style={styles.sparkle} />
          </div>

          <p style={styles.eyebrow}>Kami sedang menyiapkan sesuatu yang lebih baik</p>
          <h1 id="maintenance-title" style={styles.title}>
            SaDesa sedang dalam
            <span style={styles.titleAccent}> mode pengembangan.</span>
          </h1>
          <p style={styles.description}>
            Layanan utama belum dapat digunakan untuk sementara waktu. Namun,
            Anda sudah dapat bergabung lebih dulu dan menyiapkan akun untuk
            mulai beraktivitas saat SaDesa dibuka kembali.
          </p>

          <div style={styles.notice} role="status">
            <span style={styles.noticeIcon} aria-hidden="true">
              <AlertTriangle size={18} />
            </span>
            <div>
              <strong style={styles.noticeTitle}>Belum bisa dipakai, tetapi pendaftaran tetap terbuka</strong>
              <p style={styles.noticeText}>
                Daftarkan diri sekarang sebagai merchant atau ojek/kurir. Data dan akun Anda tetap aman.
              </p>
            </div>
          </div>

          <div style={styles.progressCard}>
            <div style={styles.progressHeader}>
              <span style={styles.progressLabel}>Status pekerjaan</span>
              <span style={styles.progressValue}>Berlangsung</span>
            </div>
            <div style={styles.progressTrack} aria-label="Pekerjaan pengembangan sedang berlangsung">
              <div style={styles.progressBar} />
            </div>
            <div style={styles.progressMeta}>
              <span><Clock3 size={15} /> Dikerjakan oleh tim SaDesa</span>
              <span>{workstream}</span>
            </div>
          </div>

          <div style={styles.actions}>
            <a href="/register/merchant" style={styles.primaryAction}>
              <ShoppingBag size={17} />
              Daftar sebagai merchant
              <ArrowRight size={17} />
            </a>
            <a href="/register/courier" style={styles.secondaryAction}>
              <Truck size={17} />
              Daftar sebagai ojek/kurir
            </a>
          </div>
          <div style={styles.reassurance}>
            <CheckCircle2 size={16} /> Setelah mendaftar, Anda dapat melengkapi profil sambil menunggu platform aktif.
          </div>
        </div>

        <footer style={styles.footer}>
          <span>© {new Date().getFullYear()} SaDesa</span>
          <span style={styles.footerDivider} aria-hidden="true">•</span>
          <a href={mailto} style={styles.footerLink}>
            <Mail size={14} /> {supportEmail}
          </a>
        </footer>
      </section>
    </main>
  );
}

const styles = {
  page: {
    position: "relative" as const,
    minHeight: "100vh",
    overflow: "hidden",
    background: "#071a17",
    color: "#f4fbf8",
    fontFamily: 'Manrope, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  backgroundGlow: {
    position: "absolute" as const,
    top: "-18rem",
    right: "-12rem",
    width: "42rem",
    height: "42rem",
    borderRadius: "999px",
    background: "radial-gradient(circle, rgba(16,185,129,.22) 0%, rgba(16,185,129,0) 68%)",
    pointerEvents: "none" as const,
  },
  shell: {
    position: "relative" as const,
    zIndex: 1,
    width: "min(100% - 40px, 1080px)",
    minHeight: "100vh",
    margin: "0 auto",
    display: "flex",
    flexDirection: "column" as const,
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "24px",
    padding: "28px 0",
  },
  brand: {
    display: "inline-flex",
    alignItems: "center",
    gap: "10px",
    color: "#f4fbf8",
    textDecoration: "none",
  },
  brandMark: {
    display: "grid",
    placeItems: "center",
    width: "40px",
    height: "40px",
    borderRadius: "13px",
    color: "#06241c",
    background: "#79e8bd",
  },
  brandName: {
    fontFamily: "Sora, Manrope, sans-serif",
    fontSize: "20px",
    fontWeight: 700,
    letterSpacing: "-0.04em",
  },
  statusPill: {
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    padding: "8px 13px",
    border: "1px solid rgba(121,232,189,.24)",
    borderRadius: "999px",
    color: "#b8e9d5",
    background: "rgba(121,232,189,.08)",
    fontSize: "12px",
    fontWeight: 700,
    letterSpacing: "0.01em",
  },
  statusDot: {
    width: "7px",
    height: "7px",
    borderRadius: "50%",
    background: "#79e8bd",
    boxShadow: "0 0 0 4px rgba(121,232,189,.12)",
  },
  content: {
    width: "min(100%, 720px)",
    margin: "auto 0",
    padding: "74px 0 92px",
  },
  iconWrap: {
    position: "relative" as const,
    display: "grid",
    placeItems: "center",
    width: "72px",
    height: "72px",
    marginBottom: "30px",
    border: "1px solid rgba(121,232,189,.3)",
    borderRadius: "22px",
    color: "#79e8bd",
    background: "rgba(121,232,189,.1)",
  },
  sparkle: {
    position: "absolute" as const,
    top: "7px",
    right: "6px",
    color: "#f6d77b",
  },
  eyebrow: {
    margin: "0 0 17px",
    color: "#79e8bd",
    fontSize: "12px",
    fontWeight: 800,
    letterSpacing: "0.12em",
    textTransform: "uppercase" as const,
  },
  title: {
    maxWidth: "680px",
    margin: 0,
    fontFamily: "Sora, Manrope, sans-serif",
    fontSize: "clamp(38px, 7vw, 72px)",
    lineHeight: 1.06,
    letterSpacing: "-0.065em",
  },
  titleAccent: {
    color: "#79e8bd",
  },
  description: {
    maxWidth: "570px",
    margin: "26px 0 0",
    color: "#a5c2b8",
    fontSize: "16px",
    lineHeight: 1.75,
  },
  notice: {
    display: "flex",
    alignItems: "flex-start",
    gap: "14px",
    marginTop: "38px",
    padding: "18px 20px",
    border: "1px solid rgba(246,215,123,.2)",
    borderRadius: "16px",
    background: "rgba(246,215,123,.06)",
  },
  noticeIcon: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: "32px",
    height: "32px",
    borderRadius: "10px",
    color: "#f6d77b",
    background: "rgba(246,215,123,.12)",
  },
  noticeTitle: {
    display: "block",
    marginBottom: "4px",
    color: "#f8e8ad",
    fontSize: "14px",
  },
  noticeText: {
    margin: 0,
    color: "#b9b79f",
    fontSize: "13px",
    lineHeight: 1.6,
  },
  progressCard: {
    marginTop: "16px",
    padding: "20px",
    border: "1px solid rgba(255,255,255,.1)",
    borderRadius: "16px",
    background: "rgba(255,255,255,.045)",
  },
  progressHeader: {
    display: "flex",
    justifyContent: "space-between",
    gap: "12px",
    marginBottom: "12px",
  },
  progressLabel: {
    color: "#d6e8e1",
    fontSize: "13px",
    fontWeight: 700,
  },
  progressValue: {
    color: "#79e8bd",
    fontSize: "12px",
    fontWeight: 800,
  },
  progressTrack: {
    height: "8px",
    overflow: "hidden",
    borderRadius: "999px",
    background: "rgba(255,255,255,.1)",
  },
  progressBar: {
    width: "68%",
    height: "100%",
    borderRadius: "inherit",
    background: "linear-gradient(90deg, #28b984, #79e8bd)",
  },
  progressMeta: {
    display: "flex",
    justifyContent: "space-between",
    gap: "18px",
    marginTop: "12px",
    color: "#78988c",
    fontSize: "11px",
  },
  actions: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap" as const,
    gap: "18px",
    marginTop: "28px",
  },
  primaryAction: {
    display: "inline-flex",
    alignItems: "center",
    gap: "10px",
    padding: "13px 18px",
    borderRadius: "12px",
    color: "#06241c",
    background: "#79e8bd",
    fontSize: "13px",
    fontWeight: 800,
    textDecoration: "none",
  },
  secondaryAction: {
    display: "inline-flex",
    alignItems: "center",
    gap: "9px",
    padding: "12px 16px",
    border: "1px solid rgba(121,232,189,.3)",
    borderRadius: "12px",
    color: "#b8e9d5",
    background: "rgba(121,232,189,.06)",
    fontSize: "13px",
    fontWeight: 800,
    textDecoration: "none",
  },
  secondaryNote: {
    display: "inline-flex",
    alignItems: "center",
    gap: "7px",
    color: "#90afa3",
    fontSize: "12px",
  },
  reassurance: {
    display: "inline-flex",
    alignItems: "center",
    gap: "7px",
    marginTop: "17px",
    color: "#90afa3",
    fontSize: "12px",
    lineHeight: 1.5,
  },
  footer: {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    padding: "24px 0",
    borderTop: "1px solid rgba(255,255,255,.08)",
    color: "#668278",
    fontSize: "11px",
  },
  footerDivider: {
    color: "#38584d",
  },
  footerLink: {
    display: "inline-flex",
    alignItems: "center",
    gap: "5px",
    color: "#8db5a6",
    textDecoration: "none",
  },
} as const;
