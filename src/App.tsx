import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from './contexts/AuthContext';
import { DialerProvider } from './contexts/DialerContext';
import { ErrorProvider } from './contexts/ErrorContext';
import ErrorBoundary from './components/ErrorBoundary';
import ProtectedRoute from './components/ProtectedRoute';
import CustomerProtectedRoute from './components/CustomerProtectedRoute';
import RequireProfileCompletion from './components/RequireProfileCompletion';
import MainLayout from './layouts/MainLayout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Contacts from './pages/Contacts';
import ContactDetails from './pages/ContactDetails';
import Companies from './pages/Companies';
import CompanyDetails from './pages/CompanyDetails';
import Deals from './pages/Deals';
import Integrations from './pages/Integrations';
import Mailbox from './pages/Mailbox';
import TeamsHub from './pages/TeamsHub';
import WhatsAppHub from './pages/WhatsAppHub';
import Messages from './pages/Messages';
import MicrosoftRedirectHandler from './components/MicrosoftRedirectHandler';

import ProfileSettings from './pages/ProfileSettings';
import Help from './pages/Help';
import TelephonyHub from './pages/TelephonyHub';
import Worksheet from "./pages/WorkSheet";
import ColdCallingHub from './pages/ColdCallingHub';
import RateQuoting from './pages/LiveQuotingWithHistory';
import OneWorldBookingPage from './pages/OneWorldBookingPage';
import SavedQuotes from './pages/SavedQuotes';
import MarginCalculator from './pages/MarginCalculator';
import TeamManagement from './pages/TeamManagement';
import Escalations from './pages/Escalations';
import Recruitment from './pages/Recruitment';
import FreightJobs from './pages/FreightJobs';
import JobTracking from './pages/JobTracking';
import TeamActivity from './pages/TeamActivity';
import ProfitCenter from './pages/ProfitCenter';
import AgentProfitProfile from './pages/AgentProfitProfile';
import Tasks from './pages/Tasks';
import EmployeeTasksAdmin from './pages/EmployeeTasksAdmin';
import MyTasks from './pages/MyTasks';
import TeamHandover from './pages/TeamHandover';
import QuickNotes from './pages/QuickNotes';
import CustomerManagement from './pages/CustomerManagement';
import CustomerMarginSettings from './pages/CustomerMarginSettings';
import CarrierServiceMaster from './pages/CarrierServiceMaster';
import CustomerLogin from './pages/CustomerLogin';
import CustomerPortal from './pages/CustomerPortal';
import CustomerBookingDetails from './pages/CustomerBookingDetails';
import CustomerQuoteRequests from './pages/CustomerQuoteRequests';
import { CUSTOMER_MANAGER_ROLES } from './lib/customerManagement';
import { RoleProvider } from './contexts/RoleContext';
import { NotificationProvider } from './contexts/NotificationContext';

import SEOManager from './components/SEOManager';
import IncomingCallBanner from './components/IncomingCallBanner';

function App() {
  return (
    <ErrorProvider>
      <ErrorBoundary>
        <AuthProvider>
          <RoleProvider>
            <NotificationProvider>
              <DialerProvider>
                <BrowserRouter>
                <SEOManager />
                <MicrosoftRedirectHandler />
                {/* Global incoming Twilio voice-call banner (Phase D). Mounted once here so it
                    works on every page; self-hides on the dialer/telephony screens. */}
                <IncomingCallBanner />
                <Toaster
                  position={typeof window !== 'undefined' && window.innerWidth < 768 ? 'top-center' : 'bottom-right'}
                  toastOptions={{
                    className: 'border border-gray-100 shadow-xl rounded-2xl font-medium text-sm',
                    style: {
                      background: '#ffffff',
                      color: '#1f2937',
                      padding: '16px',
                      boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
                      borderRadius: '16px',
                    },
                    success: {
                      iconTheme: { primary: '#22c55e', secondary: '#fff' }
                    },
                    error: {
                      iconTheme: { primary: '#ef4444', secondary: '#fff' }
                    }
                  }}
                />
                <Routes>
                  {/* Public routes */}
                  <Route path="/login"  element={<Login />} />
                  <Route path="/customer/login" element={<CustomerLogin />} />
                  <Route path="/customer/dashboard" element={
                    <CustomerProtectedRoute>
                      <CustomerPortal />
                    </CustomerProtectedRoute>
                  } />
                  <Route path="/customer/booking/:quoteId" element={
                    <CustomerProtectedRoute>
                      <CustomerBookingDetails />
                    </CustomerProtectedRoute>
                  } />
                  <Route path="/customer-login" element={<Navigate to="/customer/login" replace />} />
                  <Route path="/customer-portal" element={<Navigate to="/customer/dashboard" replace />} />
                  {/* /signup is disabled — invite-only CRM */}
                  <Route path="/signup" element={<Navigate to="/login" replace />} />
                  <Route path="/one-world-booking" element={
                    <ProtectedRoute allowedRoles={['admin', 'team_lead', 'sales_rep', 'support_agent', 'viewer']}>
                      <RequireProfileCompletion>
                        <OneWorldBookingPage />
                      </RequireProfileCompletion>
                    </ProtectedRoute>
                  } />

                  {/* Protected CRM routes */}
                  <Route path="/" element={
                    <ProtectedRoute>
                      <MainLayout />
                    </ProtectedRoute>
                  }>
                    <Route index             element={<Dashboard />} />
                    <Route path="contacts"   element={<Contacts />} />
                    <Route path="contacts/:id" element={<ContactDetails />} />
                    <Route path="companies"  element={<Companies />} />
                    <Route path="companies/:id" element={<CompanyDetails />} />
                    <Route path="deals"      element={
                      <ProtectedRoute allowedRoles={['admin', 'sales_rep', 'support_agent']}>
                        <Deals />
                      </ProtectedRoute>
                    } />
                    <Route path="tasks"      element={<Tasks />} />
                    <Route path="my-tasks"   element={<MyTasks />} />
                    <Route path="employee-tasks" element={
                      <ProtectedRoute allowedRoles={['admin']}>
                        <EmployeeTasksAdmin />
                      </ProtectedRoute>
                    } />
                    <Route path="team-handover" element={<TeamHandover />} />
                    <Route path="quick-notes" element={<QuickNotes />} />
                    <Route path="mailbox"    element={<Mailbox />} />
                    <Route path="teams"      element={<TeamsHub />} />
                    <Route path="integrations" element={<Integrations />} />
                    <Route path="whatsapp"   element={<WhatsAppHub />} />
                    <Route path="quotes" element={
                      <ProtectedRoute allowedRoles={['admin', 'team_lead', 'sales_rep', 'support_agent', 'viewer']}>
                        <RateQuoting />
                      </ProtectedRoute>
                    } />
                    <Route path="saved-quotes" element={
                      <ProtectedRoute allowedRoles={['admin', 'team_lead', 'sales_rep', 'support_agent', 'viewer']}>
                        <SavedQuotes />
                      </ProtectedRoute>
                    } />
                    <Route path="margin-calculator" element={
                      <ProtectedRoute allowedRoles={['admin', 'it_admin', 'team_lead', 'sales_rep', 'support_agent']}>
                        <MarginCalculator />
                      </ProtectedRoute>
                    } />
                    <Route path="jobs" element={
                      <ProtectedRoute allowedRoles={['admin', 'it_admin', 'team_lead', 'sales_rep', 'support_agent', 'viewer']}>
                        <FreightJobs />
                      </ProtectedRoute>
                    } />
                    <Route path="tracking" element={
                      <ProtectedRoute allowedRoles={['admin', 'it_admin', 'team_lead', 'sales_rep', 'support_agent', 'viewer']}>
                        <JobTracking />
                      </ProtectedRoute>
                    } />

                    {/* Cold Calling & Prospecting Hub */}
                    <Route path="cold-calling" element={
                      <ProtectedRoute allowedRoles={['admin', 'it_admin', 'team_lead', 'sales_rep', 'support_agent']}>
                        <ColdCallingHub />
                      </ProtectedRoute>
                    } />

                    {/* Call History & Telephony Hub */}
                    <Route path="call-history" element={<TelephonyHub />} />
                    <Route path="calls" element={<TelephonyHub />} />
                    <Route path="dialer" element={<TelephonyHub />} />
                    <Route path="telephony" element={<TelephonyHub />} />

                      {/* Call History & Telephony Hub */}
                    <Route path="workSheet" element={<Worksheet />} />  {/* Dhruv */}

                    {/* Dedicated SMS & Messages Hub */}
                    <Route path="messages" element={<Messages />} />
                    <Route path="sms" element={<Messages />} />

                    <Route path="profile"    element={<ProfileSettings />} />
                    <Route path="help"       element={<Help />} />
                    <Route path="settings"   element={<ProfileSettings />} />

                    <Route path="profit"     element={<ProfitCenter />} />
                    <Route path="profit/:agentId" element={<AgentProfitProfile />} />
                    <Route path="customers" element={
                      <ProtectedRoute allowedRoles={CUSTOMER_MANAGER_ROLES}>
                        <CustomerManagement />
                      </ProtectedRoute>
                    } />
                    <Route path="customer-quote-requests" element={
                      <ProtectedRoute allowedRoles={CUSTOMER_MANAGER_ROLES}>
                        <CustomerQuoteRequests />
                      </ProtectedRoute>
                    } />
                    <Route path="customer-margins" element={
                      <ProtectedRoute allowedRoles={CUSTOMER_MANAGER_ROLES}>
                        <CustomerMarginSettings />
                      </ProtectedRoute>
                    } />
                    <Route path="carrier-service-master" element={
                      <ProtectedRoute allowedRoles={CUSTOMER_MANAGER_ROLES}>
                        <CarrierServiceMaster />
                      </ProtectedRoute>
                    } />

                    {/* New Team Portal Routes */}
                    <Route path="team"         element={
                      <ProtectedRoute allowedRoles={['admin']}>
                        <TeamManagement />
                      </ProtectedRoute>
                    } />
                    <Route path="escalations"  element={
                      <ProtectedRoute allowedRoles={['admin']}>
                        <Escalations />
                      </ProtectedRoute>
                    } />
                    <Route path="recruitment"  element={
                      <ProtectedRoute allowedRoles={['admin']}>
                        <Recruitment />
                      </ProtectedRoute>
                    } />
                    <Route path="activity"     element={
                      <ProtectedRoute allowedRoles={['admin']}>
                        <TeamActivity />
                      </ProtectedRoute>
                    } />
                  </Route>

                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </BrowserRouter>
            </DialerProvider>
          </NotificationProvider>
        </RoleProvider>
      </AuthProvider>
    </ErrorBoundary>
  </ErrorProvider>
  );
}

export default App;
