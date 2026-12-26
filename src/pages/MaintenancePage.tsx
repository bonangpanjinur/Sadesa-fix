import { ArrowRight, BadgeCheck, Mail, ShoppingBag, Sparkles, Truck, Wrench } from "lucide-react";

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
      <style>{responsiveStyles}</style>

      <section className="maintenance-shell" style={styles.shell}>
        <header className="maintenance-header" style={styles.header}>
          <a href="/" style={styles.logoLink} aria-label="SaDesa, kembali ke beranda">
            <img
              src="/branding/sadesa-logo.png"
              alt="SaDesa"
              className="maintenance-logo"
              style={styles.logo}
            />
          </a>
          <span className="maintenance-status" style={styles.status}>
            <span style={styles.statusDot} aria-hidden="true" />
            Mode pengembangan
          </span>
        </header>

        <div className="maintenance-center" style={styles.centerContent}>
          <div style={styles.illustration} aria-hidden="true">
            <Wrench size={31} strokeWidth={1.8} />
          </div>

          <p style={styles.eyebrow}>SaDesa sedang dipersiapkan</p>
          <h1 id="maintenance-title" className="maintenance-title" style={styles.title}>
            Kami sedang melakukan
            <span style={styles.titleAccent}> pengembangan.</span>
          </h1>
          <p className="maintenance-description" style={styles.description}>
            Layanan SaDesa belum dapat digunakan untuk sementara waktu.
            Pendaftaran merchant dan ojek/kurir tetap dibuka untuk Anda yang
            ingin bergabung lebih awal.
          </p>

          <div className="maintenance-actions" style={styles.actionGroup}>
            <a className="maintenance-action" href="/register/merchant" style={{ ...styles.action, ...styles.merchantAction }}>
              <span style={styles.actionTopline}>
                <span style={{ ...styles.actionIcon, ...styles.merchantIcon }} aria-hidden="true">
                  <ShoppingBag size={20} />
                </span>
                <span style={styles.actionTag}><Sparkles size={12} /> PELUANG USAHA</span>
              </span>
              <span style={styles.actionCopy}>
                <strong style={styles.actionTitle}>Kembangkan toko Anda</strong>
                <small style={styles.actionDescription}>Jangkau lebih banyak pelanggan desa dan mulai berjualan di SaDesa.</small>
              </span>
              <span style={{ ...styles.actionCta, ...styles.merchantCta }}>Daftar merchant <ArrowRight size={15} /></span>
            </a>

            <a className="maintenance-action" href="/register/courier" style={{ ...styles.action, ...styles.courierAction }}>
              <span style={styles.actionTopline}>
                <span style={{ ...styles.actionIcon, ...styles.courierIcon }} aria-hidden="true">
                  <Truck size={20} />
                </span>
                <span style={styles.actionTag}><BadgeCheck size={12} /> MITRA PERTAMA</span>
              </span>
              <span style={styles.actionCopy}>
                <strong style={styles.actionTitle}>Raih peluang penghasilan</strong>
                <small style={styles.actionDescription}>Bergabung sebagai mitra ojek/kurir dan bantu antar pesanan warga.</small>
              </span>
              <span style={{ ...styles.actionCta, ...styles.courierCta }}>Daftar sekarang <ArrowRight size={15} /></span>
            </a>
          </div>

          <p style={styles.note}>
            <span style={styles.noteStrong}>Gratis pendaftaran.</span> Daftar lebih awal dan siapkan profil Anda sebelum SaDesa dibuka.
          </p>
        </div>

        <footer className="maintenance-footer" style={styles.footer}>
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
    gap: "12px",
    marginTop: "30px",
    textAlign: "left" as const,
  },
  action: {
    display: "flex",
    alignItems: "stretch",
    flexDirection: "column" as const,
    gap: "12px",
    minWidth: 0,
    padding: "18px",
    border: "1px solid #e3ebe7",
    borderRadius: "18px",
    color: "#183b2d",
    background: "#ffffff",
    boxShadow: "0 10px 28px rgba(31, 85, 60, .08)",
    textDecoration: "none",
    transition: "transform .2s ease, box-shadow .2s ease",
  },
  merchantAction: {
    borderColor: "#bde8d1",
    background: "linear-gradient(145deg, #ffffff 55%, #f2fcf6 100%)",
  },
  courierAction: {
    borderColor: "#f1c9c9",
    background: "linear-gradient(145deg, #ffffff 55%, #fff5f5 100%)",
  },
  actionTopline: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "10px",
  },
  actionIcon: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: "42px",
    height: "42px",
    borderRadius: "13px",
  },
  merchantIcon: {
    color: "#0b7a4b",
    background: "#e8f8ee",
  },
  courierIcon: {
    color: "#c52d2d",
    background: "#fff0f0",
  },
  actionTag: {
    display: "inline-flex",
    alignItems: "center",
    gap: "5px",
    marginLeft: "auto",
    color: "#719087",
    fontSize: "9px",
    fontWeight: 800,
    letterSpacing: "0.08em",
  },
  actionCopy: {
    display: "flex",
    flex: 1,
    minWidth: 0,
    flexDirection: "column" as const,
    gap: "6px",
  },
  actionTitle: {
    overflow: "hidden",
    color: "#244b3b",
    fontSize: "15px",
    lineHeight: 1.3,
    textOverflow: "ellipsis",
  },
  actionDescription: {
    color: "#789187",
    fontSize: "11px",
    lineHeight: 1.55,
  },
  actionCta: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "7px",
    width: "100%",
    padding: "10px 12px",
    borderRadius: "10px",
    fontSize: "11px",
    fontWeight: 800,
  },
  merchantCta: {
    color: "#ffffff",
    background: "#0b7a4b",
  },
  courierCta: {
    color: "#ffffff",
    background: "#d33434",
  },
  note: {
    margin: "18px 0 0",
    color: "#7c9188",
    fontSize: "11px",
  },
  noteStrong: {
    color: "#0b7a4b",
    fontWeight: 800,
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

const responsiveStyles = `
  .maintenance-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  @media (max-width: 640px) {
    .maintenance-shell {
      width: min(calc(100% - 28px), 1160px);
    }

    .maintenance-header {
      align-items: flex-start;
      padding: 20px 0;
    }

    .maintenance-logo {
      width: 122px !important;
    }

    .maintenance-status {
      padding: 7px 9px !important;
      font-size: 10px !important;
    }

    .maintenance-center {
      padding: 40px 0 48px !important;
    }

    .maintenance-title {
      font-size: clamp(29px, 9vw, 42px) !important;
    }

    .maintenance-description {
      font-size: 13px !important;
      line-height: 1.65 !important;
    }

    .maintenance-actions {
      grid-template-columns: 1fr;
      gap: 10px;
      margin-top: 24px !important;
    }

    .maintenance-action {
      padding: 15px !important;
    }

    .maintenance-footer {
      flex-wrap: wrap;
      padding: 18px 0 !important;
    }
  }
`;
