import { ArrowRight, Mail, ShoppingBag, Truck, Wrench } from "lucide-react";

export interface MaintenancePageProps {
  /** Optional address shown by the contact action. */
  supportEmail?: string;
  /** Optional label for the current workstream. */
  workstream?: string;
}

/** Simple, standalone maintenance landing page using the official SaDesa branding. */
export default function MaintenancePage({
  supportEmail = "halo@sadesa.id",
  workstream = "Penyempurnaan platform",
}: MaintenancePageProps) {
  const mailto = `mailto:${supportEmail}?subject=Pertanyaan%20tentang%20SaDesa`;

  return (
    <main style={styles.page} aria-labelledby="maintenance-title">
      <div style={styles.topAccent} aria-hidden="true" />

      <section style={styles.shell}>
        <header style={styles.header}>
          <a href="/" style={styles.logoLink} aria-label="SaDesa, kembali ke beranda">
            <img
              src="/branding/sadesa-logo.png"
              alt="SaDesa"
              style={styles.logo}
            />
          </a>
          <span style={styles.status}>
            <span style={styles.statusDot} aria-hidden="true" />
            Mode pengembangan
          </span>
        </header>

        <div style={styles.centerContent}>
          <div style={styles.illustration} aria-hidden="true">
            <Wrench size={31} strokeWidth={1.8} />
          </div>

          <p style={styles.eyebrow}>SaDesa sedang dipersiapkan</p>
          <h1 id="maintenance-title" style={styles.title}>
            Kami sedang melakukan
            <span style={styles.titleAccent}> pengembangan.</span>
          </h1>
          <p style={styles.description}>
            Layanan SaDesa belum dapat digunakan untuk sementara waktu.
            Pendaftaran merchant dan ojek/kurir tetap dibuka untuk Anda yang
            ingin bergabung lebih awal.
          </p>

          <div style={styles.actionGroup}>
            <a href="/register/merchant" style={{ ...styles.action, ...styles.merchantAction }}>
              <span style={{ ...styles.actionIcon, ...styles.merchantIcon }} aria-hidden="true">
                <ShoppingBag size={19} />
              </span>
              <span style={styles.actionCopy}>
                <strong style={styles.actionTitle}>Daftar sebagai merchant</strong>
                <small style={styles.actionDescription}>Buka toko dan mulai berjualan</small>
              </span>
              <ArrowRight size={18} style={styles.actionArrow} />
            </a>

            <a href="/register/courier" style={{ ...styles.action, ...styles.courierAction }}>
              <span style={{ ...styles.actionIcon, ...styles.courierIcon }} aria-hidden="true">
                <Truck size={19} />
              </span>
              <span style={styles.actionCopy}>
                <strong style={styles.actionTitle}>Daftar sebagai ojek/kurir</strong>
                <small style={styles.actionDescription}>Gabung menjadi mitra pengantaran</small>
              </span>
              <ArrowRight size={18} style={styles.actionArrow} />
            </a>
          </div>

          <p style={styles.note}>
            Pendaftaran dapat dilakukan sekarang. {workstream} masih berlangsung.
          </p>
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
    minHeight: "100vh",
    background: "#ffffff",
    color: "#19352b",
    fontFamily: 'Manrope, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  topAccent: {
    height: "4px",
    background: "linear-gradient(90deg, #0b7a4b 0 72%, #d82f2f 72% 100%)",
  },
  shell: {
    width: "min(calc(100% - 48px), 1160px)",
    minHeight: "calc(100vh - 4px)",
    margin: "0 auto",
    display: "flex",
    flexDirection: "column" as const,
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "20px",
    padding: "28px 0",
  },
  logoLink: {
    display: "inline-flex",
    alignItems: "center",
  },
  logo: {
    display: "block",
    width: "148px",
    height: "auto",
    objectFit: "contain" as const,
  },
  status: {
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    padding: "8px 12px",
    border: "1px solid #d8eee3",
    borderRadius: "999px",
    color: "#16734b",
    background: "#f3fbf6",
    fontSize: "12px",
    fontWeight: 700,
  },
  statusDot: {
    width: "7px",
    height: "7px",
    borderRadius: "50%",
    background: "#0b9b5e",
    boxShadow: "0 0 0 4px #dff5e9",
  },
  centerContent: {
    width: "min(100%, 650px)",
    margin: "auto",
    padding: "64px 0 76px",
    textAlign: "center" as const,
  },
  illustration: {
    display: "grid",
    placeItems: "center",
    width: "68px",
    height: "68px",
    margin: "0 auto 24px",
    border: "1px solid #bde8d1",
    borderRadius: "20px",
    color: "#0b7a4b",
    background: "#effaf3",
  },
  eyebrow: {
    margin: "0 0 13px",
    color: "#d82f2f",
    fontSize: "12px",
    fontWeight: 800,
    letterSpacing: "0.1em",
    textTransform: "uppercase" as const,
  },
  title: {
    margin: 0,
    fontFamily: "Sora, Manrope, sans-serif",
    color: "#183b2d",
    fontSize: "clamp(32px, 5vw, 54px)",
    lineHeight: 1.12,
    letterSpacing: "-0.06em",
  },
  titleAccent: {
    color: "#0b8b55",
  },
  description: {
    maxWidth: "560px",
    margin: "20px auto 0",
    color: "#61786d",
    fontSize: "15px",
    lineHeight: 1.75,
  },
  actionGroup: {
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: "12px",
    marginTop: "30px",
    textAlign: "left" as const,
  },
  action: {
    display: "flex",
    alignItems: "center",
    gap: "11px",
    minWidth: 0,
    padding: "14px",
    border: "1px solid #e3ebe7",
    borderRadius: "15px",
    color: "#183b2d",
    background: "#ffffff",
    boxShadow: "0 8px 24px rgba(31, 85, 60, .07)",
    textDecoration: "none",
  },
  merchantAction: {
    borderColor: "#bde8d1",
  },
  courierAction: {
    borderColor: "#f1c9c9",
  },
  actionIcon: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: "38px",
    height: "38px",
    borderRadius: "11px",
  },
  merchantIcon: {
    color: "#0b7a4b",
    background: "#e8f8ee",
  },
  courierIcon: {
    color: "#c52d2d",
    background: "#fff0f0",
  },
  actionCopy: {
    display: "flex",
    flex: 1,
    minWidth: 0,
    flexDirection: "column" as const,
    gap: "3px",
  },
  actionTitle: {
    overflow: "hidden",
    color: "#244b3b",
    fontSize: "12px",
    whiteSpace: "nowrap" as const,
    textOverflow: "ellipsis",
  },
  actionDescription: {
    overflow: "hidden",
    color: "#789187",
    fontSize: "10px",
    whiteSpace: "nowrap" as const,
    textOverflow: "ellipsis",
  },
  actionArrow: {
    flexShrink: 0,
    color: "#7e9c8f",
  },
  note: {
    margin: "18px 0 0",
    color: "#7c9188",
    fontSize: "11px",
  },
  footer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "9px",
    padding: "22px 0",
    borderTop: "1px solid #edf2ef",
    color: "#8ca198",
    fontSize: "11px",
  },
  footerDivider: {
    color: "#c7d7cf",
  },
  footerLink: {
    display: "inline-flex",
    alignItems: "center",
    gap: "5px",
    color: "#648276",
    textDecoration: "none",
  },
} as const;
