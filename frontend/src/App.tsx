import { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAuthStore } from './store/auth';
import api from './services/api';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import ClientsPage from './pages/Clients';
import ClientDetail from './pages/Clients/ClientDetail';
import MeetingsPage from './pages/Meetings';
import TasksPage from './pages/Tasks';
import PaymentsPage from './pages/Payments';
import DocumentsPage from './pages/Documents';
import AIPage from './pages/AI';
import CalendarPage from './pages/Calendar';
import AccountingPage from './pages/Accounting';
import ClientPortal from './pages/ClientPortal';
import Verify from './pages/Verify';
import Install from './pages/Install';
import SettingsPage from './pages/Settings';
import QuotesPage from './pages/Quotes';
import ProjectsPage from './pages/Projects';
import ContractsPage from './pages/Contracts';
import SignContract from './pages/Contracts/SignContract';
import ReviewQuote from './pages/Quotes/ReviewQuote';
import LeadsPage from './pages/Leads';
import PartnersPage from './pages/Partners';
import PartnerDetail from './pages/Partners/PartnerDetail';
import ConsultsPage from './pages/Consults';
import SocialPage from './pages/Social';
import ServicesPage from './pages/Services';
import ContactsPage from './pages/Marketing/Contacts';
import CampaignsPage from './pages/Marketing/Campaigns';
import CampaignReport from './pages/Marketing/Report';
import TrackingPage from './pages/Marketing/Tracking';
import LivePage from './pages/Marketing/Live';
import SentEmailsPage from './pages/Marketing/SentEmails';
import AlertsPage from './pages/Alerts';
import CampaignEditor from './pages/Marketing/Editor';
import Unsubscribe from './pages/Unsubscribe';
import FillQuestionnaire from './pages/Questionnaire/Fill';
import PromoReport from './pages/PromoReport';
import MorePage from './pages/More';
import AssistantPage from './pages/Assistant';
import MarketingHub from './pages/Marketing/Hub';

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user } = useAuthStore();
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function RequireCoach({ children }: { children: React.ReactNode }) {
  const { user } = useAuthStore();
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== 'COACH') return <Navigate to="/portal" replace />;
  return <>{children}</>;
}

const RENEW_EVERY_MS = 12 * 60 * 60 * 1000;

// Sliding session: every time the app is opened (or brought back to the foreground) the token is renewed.
function useSessionRenewal() {
  const setAuth = useAuthStore((s) => s.setAuth);
  useEffect(() => {
    let lastRenewal = 0;
    const renew = () => {
      if (!localStorage.getItem('token') || Date.now() - lastRenewal < RENEW_EVERY_MS) return;
      lastRenewal = Date.now();
      api.get('/auth/me')
        .then(({ data }) => { if (data?.token && data?.user) setAuth(data.user, data.token); })
        .catch(() => { lastRenewal = 0; });
    };
    renew();
    const onVisible = () => { if (document.visibilityState === 'visible') renew(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [setAuth]);
}

export default function App() {
  const { user } = useAuthStore();
  useSessionRenewal();

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/login"
          element={user ? <Navigate to={user.role === 'COACH' ? '/' : '/portal'} replace /> : <Login />}
        />
        <Route path="/verify" element={<Verify />} />
        <Route path="/install" element={<Install />} />

        <Route element={<RequireCoach><Layout /></RequireCoach>}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/alerts" element={<AlertsPage />} />
          <Route path="/clients" element={<ClientsPage />} />
          <Route path="/clients/:id" element={<ClientDetail />} />
          <Route path="/meetings" element={<MeetingsPage />} />
          <Route path="/tasks" element={<TasksPage />} />
          <Route path="/payments" element={<PaymentsPage />} />
          <Route path="/documents" element={<DocumentsPage />} />
          <Route path="/ai" element={<AIPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/accounting" element={<AccountingPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/quotes" element={<QuotesPage />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/contracts" element={<ContractsPage />} />
          <Route path="/leads" element={<LeadsPage />} />
          <Route path="/partners" element={<PartnersPage />} />
          <Route path="/partners/:id" element={<PartnerDetail />} />
          <Route path="/consults" element={<ConsultsPage />} />
          <Route path="/social" element={<SocialPage />} />
          <Route path="/services" element={<ServicesPage />} />
          <Route path="/more" element={<MorePage />} />
          <Route path="/assistant" element={<AssistantPage />} />
          <Route path="/marketing" element={<MarketingHub />} />
          <Route path="/marketing/contacts" element={<ContactsPage />} />
          <Route path="/marketing/campaigns" element={<CampaignsPage />} />
          <Route path="/marketing/campaigns/:id/report" element={<CampaignReport />} />
          <Route path="/marketing/tracking" element={<TrackingPage />} />
          <Route path="/marketing/sent" element={<SentEmailsPage />} />
        </Route>
        <Route path="/marketing/campaigns/:id/edit" element={<RequireCoach><CampaignEditor /></RequireCoach>} />
        <Route path="/live" element={<RequireCoach><LivePage /></RequireCoach>} />
        <Route path="/unsubscribe/:token" element={<Unsubscribe />} />

        <Route path="/sign-contract/:id" element={<SignContract />} />
        <Route path="/review-quote/:id" element={<ReviewQuote />} />
        <Route path="/q/:token" element={<FillQuestionnaire />} />
        <Route path="/r/:token" element={<PromoReport />} />

        <Route
          path="/portal"
          element={<RequireAuth><ClientPortal /></RequireAuth>}
        />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
