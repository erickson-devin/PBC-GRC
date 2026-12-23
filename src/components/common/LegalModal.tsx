import React, { useState } from 'react';
import {
  X,
  Shield,
  FileText,
  Lock,
  Download,
  Copy,
  Check,
  Search,
  Printer,
  ExternalLink,
} from 'lucide-react';

import { DialogOverlay, DialogTitle } from './DialogOverlay';
import { copyText, COPY_FAILED_MESSAGE } from '../../utils/clipboard';
export type LegalTab = 'privacy' | 'terms';

interface LegalModalProps {
  isOpen: boolean;
  initialTab?: LegalTab;
  onClose: () => void;
}

export const LegalModal: React.FC<LegalModalProps> = ({
  isOpen,
  initialTab = 'privacy',
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<LegalTab>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [copyFailed, setCopyFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  // Sync initialTab when modal opens
  React.useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setSearchQuery('');
    }
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  const privacySections = [
    {
      title: '1. Overview & Commitment to Defense Data Protection',
      content: `Pitch Black Cyber provides cybersecurity compliance software, automated System Security Plan (SSP) authoring tools, and evidence vault management to Defense Industrial Base (DIB) contractors, aerospace organizations, and Managed Service Providers (MSPs).

Because our customers operate under strict Department of Defense (DoD) regulatory standards—including FAR 52.204-21, DFARS 252.204-7012, NIST SP 800-171, and CMMC 2.0 Level 1—we have designed our data practices around strict tenant isolation, recorded evidence hashes, and minimal data collection.`,
    },
    {
      title: '2. Information We Collect',
      content: `• Customer Account & Identity Information: Contact name, corporate work email, direct phone number, organization name, CAGE Code, SAM.gov status, and in-scope user count.
• Local Account Credentials: Your name, work email and a password you choose. Passwords are stored only as salted bcrypt hashes on the customer's own infrastructure; plaintext passwords are never stored or transmitted to Pitch Black Cyber. Sessions use locally signed tokens that expire after 8 hours.
• Compliance Assessment & Evidence Data: System Security Plan (SSP) details, network boundary narratives, designated system owners, custom control implementation statements, and uploaded audit evidence artifacts stored in the customer's on-premises evidence vault.
• Security & Audit Logs: Timestamps and acting accounts of control modifications, evidence uploads and other recorded actions, kept in the installation's audit records. The server log records the network address of failed sign-in attempts. No diagnostic telemetry is sent to Pitch Black Cyber.`,
    },
    {
      title: '3. How We Use Your Information',
      content: `We process customer data exclusively to deliver and secure our compliance enclave services:
1. Provisioning isolated tenant enclaves in the customer's on-premises PostgreSQL database and evidence vault.
2. Generating compliance deliverables (System Security Plans, SPRS matrices, and evidence packages).
3. Identity verification with local password accounts (accounts lock after repeated failed attempts) and time-based one-time-password multi-factor authentication, which the operator can require for every account or for privileged accounts.
4. Providing technical support and solutions architect guidance.
5. Maintaining audit records and detecting unauthorized access.

We DO NOT sell, monetize, rent, or trade your personal or organizational data. We DO NOT use your compliance narratives or evidence files to train public artificial intelligence models.`,
    },
    {
      title: '4. Multi-Tenant Data Isolation & Security Architecture',
      content: `• Evidence File Hashes: For an organization kept on the on-premises server, the server computes the SHA-256 of each evidence file it receives and records it with the file. The server can check a stored file against its recorded SHA-256 when a user asks for it. Opening or downloading a file does not run that check.
• Organizations Kept Only in a Browser: Evidence files stay in that browser unless the organization is moved to the server. The browser records a file's SHA-256 only when the page is opened over HTTPS, or as localhost on the computer that runs PBC-GRC; otherwise none is recorded. The check on request is not available for these files.
• Tenant Partitioning: Database records are partitioned using PostgreSQL Row-Level Security (RLS) ensuring strict logical segregation between contractor enclaves.
• Encryption in Transit & at Rest: When the installation is served over HTTPS with the supplied nginx configuration, data in transit between a browser and the installation is encrypted using TLS 1.3. The operator can require HTTPS; plain-HTTP requests are then refused or redirected, except the health check. All persistent data resides on customer-controlled on-premises storage and is protected at rest by the customer's volume encryption.
• Hosting: PBC-GRC is hosted on-premises by the customer; documents and CUI never leave the customer's enclave.`,
    },
    {
      title: '5. Third-Party Sub-processors',
      content: `• Hosting: PBC-GRC is hosted on-premises by the customer; documents and CUI never leave the customer's enclave.
• No third-party sub-processors: compute, the database, evidence storage and authentication all run on the customer's own infrastructure; no cloud provider or identity provider processes customer data.`,
    },
    {
      title: '6. Data Retention & Deletion',
      content: `• While the Software Is in Use: Tenant configuration, compliance narratives and evidence files are kept on the customer's own infrastructure for as long as the customer keeps them there. Pitch Black Cyber holds no copy.
• Upon Contract Termination: The customer operates the installation and holds its data. Pitch Black Cyber has no access to it and cannot delete it. Removing the database, the evidence files and any backups at the end of a contract is the customer's own action on its own servers and storage. The software does not overwrite or sanitize storage media.
• Customer Backups: Administrators may export a complete JSON or Markdown archive of their entire assessment state and evidence manifest at any time via the top navigation bar.`,
    },
    {
      title: '7. Contact Information',
      content: `Pitch Black Cyber, LLC
Attention: Privacy & Information Security Officer
Email: privacy@pitchblackcyber.com
Support: support@pitchblackcyber.com
Website: https://pitchblackcyber.com`,
    },
  ];

  const termsSections = [
    {
      title: '1. Acceptance of Terms',
      content: `These Terms of Service ("Agreement") constitute a legally binding agreement between Pitch Black Cyber, LLC and the organization, company, or individual ("Customer", "you", or "your") accessing or using the PBC-GRC platform, website, API, or related compliance services (collectively, the "Service").

BY ACCESSING THE SERVICE, EXECUTING AN ORDER FORM, OR SIGNING IN, YOU AGREE TO BE BOUND BY THIS AGREEMENT.`,
    },
    {
      title: '2. Licensing',
      content: `PBC-GRC is licensed to Customer under the terms of the order form or written agreement between Customer and Pitch Black Cyber, LLC. Unless that agreement says otherwise, the license is non-exclusive, non-transferable and limited to Customer's internal compliance use, for the number of tenants, users and assessment programs the agreement provides for.`,
    },
    {
      title: '3. CMMC Regulatory Disclaimer & Advisory Nature',
      content: `CRITICAL NOTICE REGARDING DEFENSE CERTIFICATIONS:
PBC-GRC is compliance documentation, readiness tracking, and System Security Plan (SSP) generation software installed on the customer's own infrastructure.
1. Not a Certified C3PAO: Pitch Black Cyber is a technology provider, not a Certified Third-Party Assessment Organization (C3PAO), nor a representative of the Department of Defense (DoD) or the Cyber AB.
2. Readiness Tool: While PBC-GRC structures your evidence, narratives, and procedures strictly in accordance with FAR 52.204-21, DFARS 252.204-7012, and CMMC 2.0 Level 1 requirements, the use of this software does not constitute an official Department of Defense assessment or guarantee certification.
3. Customer Responsibility: Customer remains solely responsible for the actual implementation, enforcement, operational verification, and accuracy of the technical security safeguards and statements documented within the platform.`,
    },
    {
      title: '4. Customer Data, Ownership & Intellectual Property',
      content: `• Customer Data Ownership: Customer retains all right, title, and interest (including all intellectual property and proprietary rights) in and to all data, System Security Plans, control narratives, organizational metadata, and evidence files uploaded or created by Customer within the Service. Pitch Black Cyber acquires no ownership rights in Customer Data.
• Platform Intellectual Property: Pitch Black Cyber retains all right, title, and interest in and to the PBC-GRC platform, software architecture, user interfaces, control mapping algorithms, documentation templates, visual designs, and logos.
• Data Portability: Customer may export its complete compliance dataset, System Security Plans, and evidence manifests in open standards (JSON and Markdown) at any time during an active subscription without penalty or proprietary lock-in.`,
    },
    {
      title: '5. Acceptable Use Policy & Defense Security Standards',
      content: `Customer agrees that it shall not, and shall not permit any authorized user to:
1. Classified Information Prohibition: Upload, transmit, or process any Classified National Security Information (Confidential, Secret, or Top Secret) within the Service. PBC-GRC is designed for unclassified compliance work, including Federal Contract Information (FCI) and Controlled Unclassified Information (CUI) kept on the customer's own infrastructure.
2. Tampering & Reverse Engineering: Reverse engineer, decompile, disassemble, or attempt to derive the source code or underlying schemas of the Service.
3. Unauthorized Penetration Testing: Perform denial-of-service (DoS) attacks, automated penetration scans, or vulnerability exploitation against the production infrastructure without prior written authorization from Pitch Black Cyber.
4. Credential Security: Share user login credentials, or bypass or weaken the authentication controls of the Service or of the customer's enclave.`,
    },
    {
      title: '6. Service Availability & Support',
      content: `• Availability: PBC-GRC is hosted on-premises by the customer, so availability depends on the customer's own infrastructure.
• Technical Support: Standard email and solutions architect support is available Monday through Friday during standard business hours via support@pitchblackcyber.com.`,
    },
    {
      title: '7. Limitation of Liability',
      content: `TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW:
1. IN NO EVENT SHALL PITCH BLACK CYBER, LLC BE LIABLE FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES (INCLUDING LOSS OF PROFITS, REVENUE, DATA, OR DEFENSE CONTRACT OPPORTUNITIES).
2. PITCH BLACK CYBER'S AGGREGATE LIABILITY ARISING OUT OF OR RELATED TO THIS AGREEMENT SHALL BE STRICTLY LIMITED TO THE TOTAL AMOUNT PAID BY CUSTOMER HEREUNDER FOR THE SERVICE IN THE TWELVE (12) MONTHS PRECEDING THE INCIDENT GIVING RISE TO LIABILITY.`,
    },
    {
      title: '8. Governing Law & Dispute Resolution',
      content: `This Agreement shall be governed by and construed in accordance with the laws of the State of Delaware, United States, without regard to its conflict of law principles. Any dispute arising out of or relating to this Agreement shall be resolved through binding arbitration administered in accordance with the American Arbitration Association (AAA) commercial arbitration rules.`,
    },
    {
      title: '9. Contact & Notices',
      content: `Pitch Black Cyber, LLC
Attention: Legal & Contracts Department
Email: legal@pitchblackcyber.com
Support: support@pitchblackcyber.com
Website: https://pitchblackcyber.com`,
    },
  ];

  const currentSections = activeTab === 'privacy' ? privacySections : termsSections;

  const filteredSections = searchQuery.trim()
    ? currentSections.filter(
        (s) =>
          s.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
          s.content.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : currentSections;

  const fullText = currentSections.map((s) => `${s.title}\n\n${s.content}`).join('\n\n---\n\n');

  const handleCopy = () => {
    void copyText(fullText).then((ok) => {
      setCopyFailed(!ok);
      if (!ok) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleDownload = () => {
    const filename = activeTab === 'privacy' ? 'PBC_GRC_Privacy_Policy.txt' : 'PBC_GRC_Terms_of_Service.txt';
    const blob = new Blob([fullText], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handlePrint = () => {
    const printWindow = window.open('', '_blank');
    if (printWindow) {
      printWindow.document.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <title>${activeTab === 'privacy' ? 'Privacy Policy' : 'Terms of Service'} — Pitch Black Cyber</title>
            <style>
              body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.6; padding: 40px; color: #111; max-width: 800px; margin: 0 auto; }
              h1 { font-size: 24px; border-bottom: 2px solid #333; padding-bottom: 8px; margin-bottom: 20px; }
              h2 { font-size: 18px; margin-top: 24px; color: #1e293b; }
              p { white-space: pre-line; margin-bottom: 16px; font-size: 14px; }
              .meta { font-size: 12px; color: #64748b; margin-bottom: 30px; }
            </style>
          </head>
          <body>
            <h1>${activeTab === 'privacy' ? 'Pitch Black Cyber — Privacy Policy' : 'Pitch Black Cyber — Terms of Service'}</h1>
            <div class="meta">Effective Date: September 1, 2026 | Product: PBC-GRC (grc.pitchblackcyber.com) | Entity: Pitch Black Cyber, LLC</div>
            ${currentSections
              .map(
                (s) => `
              <h2>${s.title}</h2>
              <p>${s.content}</p>
            `
              )
              .join('')}
          </body>
        </html>
      `);
      printWindow.document.close();
      printWindow.focus();
      setTimeout(() => printWindow.print(), 250);
    }
  };

  return (
    <DialogOverlay onClose={onClose} className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
      <div className="relative w-full max-w-4xl bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-fadeIn">
        {/* Modal Header */}
        <div className="px-6 py-5 border-b border-slate-800 bg-slate-950/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <DialogTitle as="h3" className="text-lg font-bold text-white tracking-tight">
                  Pitch Black Cyber Legal Center
                </DialogTitle>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-xs font-bold">
                  Effective Sept 2026
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Defense Industrial Base compliance policies & software license agreement
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
              aria-label="Close Legal Modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Selector & Controls Bar */}
        <div className="px-6 py-3 bg-slate-900/60 border-b border-slate-800 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          {/* Document Tabs */}
          <div className="flex items-center gap-1.5 p-1 bg-slate-950/80 rounded-xl border border-slate-800 self-start">
            <button
              onClick={() => setActiveTab('privacy')}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 ${
                activeTab === 'privacy'
                  ? 'bg-brand-600 text-white shadow-md shadow-brand-500/25'
                  : 'text-slate-400 hover:text-white hover:bg-slate-850'
              }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Privacy Policy</span>
            </button>

            <button
              onClick={() => setActiveTab('terms')}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 ${
                activeTab === 'terms'
                  ? 'bg-brand-600 text-white shadow-md shadow-brand-500/25'
                  : 'text-slate-400 hover:text-white hover:bg-slate-850'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Terms of Service</span>
            </button>
          </div>

          {/* Search + Action Icons */}
          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-60">
              <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400" />
              <input
                type="text"
                placeholder="Search clause or policy..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-950 border border-slate-800 rounded-xl text-white placeholder-slate-400 focus:outline-none focus:border-brand-500"
              />
            </div>

            <button
              onClick={handleCopy}
              title="Copy Document Text"
              className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-750 text-slate-300 hover:text-white border border-slate-700/80 transition-colors"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
            </button>
            <span role="status" aria-live="polite" className={copyFailed ? 'text-xs text-amber-300' : 'sr-only'}>{copyFailed ? COPY_FAILED_MESSAGE : ''}</span>

            <button
              onClick={handleDownload}
              title="Download Document"
              className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-750 text-slate-300 hover:text-white border border-slate-700/80 transition-colors"
            >
              <Download className="w-4 h-4" />
            </button>

            <button
              onClick={handlePrint}
              title="Print Document"
              className="p-2 rounded-xl bg-slate-800/80 hover:bg-slate-750 text-slate-300 hover:text-white border border-slate-700/80 transition-colors"
            >
              <Printer className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Document Content Scroll Area */}
        <div className="flex-1 overflow-y-auto p-6 sm:p-8 space-y-6 text-slate-300 text-xs sm:text-sm leading-relaxed">
          {/* Document Header Banner */}
          <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800/80 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
            <div>
              <span className="font-bold text-white">
                {activeTab === 'privacy'
                  ? 'Pitch Black Cyber, LLC — Platform Privacy Policy'
                  : 'Pitch Black Cyber, LLC — Master Subscription Terms of Service'}
              </span>
              <p className="text-slate-400 text-xs mt-0.5">
                Governing grc.pitchblackcyber.com • Dedicated CMMC 2.0 & FAR 52.204-21 Enclaves
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 font-mono text-xs text-slate-300">
                Ver: 2026.1
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-brand-500/15 border border-brand-500/30 font-mono text-xs text-brand-300">
                Delaware, USA
              </span>
            </div>
          </div>

          {filteredSections.length === 0 ? (
            <div className="py-12 text-center text-slate-400">
              No matching sections found for "{searchQuery}".
            </div>
          ) : (
            filteredSections.map((section, idx) => (
              <section key={idx} className="space-y-2 pb-5 border-b border-slate-800/60 last:border-b-0">
                <h4 className="text-sm sm:text-base font-bold text-white tracking-tight flex items-center gap-2">
                  <span className="text-brand-400">§</span>
                  <span>{section.title}</span>
                </h4>
                <p className="text-slate-300 text-xs sm:text-sm whitespace-pre-line leading-relaxed font-normal">
                  {section.content}
                </p>
              </section>
            ))
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 border-t border-slate-800 bg-slate-950/80 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-400">
          <div className="flex items-center gap-4">
            <span>Questions?</span>
            <a
              href="mailto:legal@pitchblackcyber.com"
              className="text-brand-400 hover:text-brand-300 font-medium flex items-center gap-1"
            >
              <span>legal@pitchblackcyber.com</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={onClose}
              className="px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-xs transition-colors"
            >
              Close Window
            </button>
          </div>
        </div>
      </div>
    </DialogOverlay>
  );
};
