import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { setExpiredHandler, signedIn } from './api';
import Layout from './Layout';
import Customers from './pages/Customers';
import Activity from './pages/Activity';
import Dashboard from './pages/Dashboard';
import PartnerOverview from './pages/PartnerOverview';
import Drivers from './pages/Drivers';
import Recordings from './pages/Recordings';
import { Adjustments, Debts } from './pages/Finance';
import { Payout, Reconciliation, Revenue, Wallet } from './pages/FinanceScreens';
import OnboardingDetail from './pages/OnboardingDetail';
import Person from './pages/Person';
import { LedgerPage } from './pages/Insights';
import VehicleDetail from './pages/VehicleDetail';
import { VehiclePlanDetail, VehiclePlans } from './pages/VehiclePlans';
import { VehicleSavings, VehicleSavingsDetail } from './pages/VehicleSavings';
import HomeCards from './pages/HomeCards';
import Vehicles from './pages/Vehicles';
import { AssetTypes } from './pages/Catalog';
import Promos from './pages/Promos';
import { BonusAwards, BonusRules, Referrals } from './pages/Bonus';
import TripReviews from './pages/TripReviews';
import Performance from './pages/Performance';
import Businesses from './pages/Businesses';
import Fleet from './pages/Fleet';
import FleetDetail from './pages/FleetDetail';
import DriverReminders from './pages/DriverReminders';
import LiveTrips from './pages/LiveTrips';
import { CancellationPolicy, OperatingArea, RevenueSetup, VehicleSavingsSetup, DriverSearchSetup } from './pages/Rules';
import { SupportQueue, TicketDetail } from './pages/SupportDesk';
import { MemberDetail, Members, Roles } from './pages/Team';
import Live from './pages/Live';
import Login from './pages/Login';
import { ForgotPassword, ResetPassword } from './pages/ForgotPassword';
import Pricing from './pages/Pricing';
import SurgeAreas from './pages/SurgeAreas';
import Safety from './pages/Safety';
import SosDetail from './pages/SosDetail';
import TripDetail from './pages/TripDetail';
import Trips from './pages/Trips';

export default function App() {
  const nav = useNavigate();
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem('theme') ?? 'dark'; } catch { return 'dark'; } });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('theme', theme); } catch { /* not saved in a private window */ }
  }, [theme]);
  useEffect(() => { setExpiredHandler(() => nav('/login')); }, [nav]);

  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route element={signedIn() ? <Layout toggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')} /> : <Navigate to="/login" replace />}>
        <Route index element={<Dashboard />} />
        <Route path="partner" element={<PartnerOverview />} />
        <Route path="live" element={<Live />} />
        <Route path="gps-monitoring" element={<LiveTrips />} />
        <Route path="safety" element={<Safety />} />
        <Route path="safety/:id" element={<SosDetail />} />
        <Route path="customers" element={<Customers />} />
        <Route path="trips" element={<Trips tab="overview" />} />
        <Route path="trips/logs" element={<Trips tab="logs" />} />
        <Route path="trips/:id" element={<TripDetail />} />
        <Route path="pricing" element={<Pricing />} />
        <Route path="setup/surge" element={<SurgeAreas />} />
        <Route path="drivers" element={<Drivers />} />
        <Route path="performance" element={<Performance />} />
        <Route path="onboarding/:id" element={<OnboardingDetail />} />
        <Route path="people/:id" element={<Person />} />
        <Route path="setup/home-cards" element={<HomeCards />} />
        <Route path="setup/bonus-rules" element={<BonusRules />} />
        <Route path="setup/bonus-awards" element={<BonusAwards />} />
        <Route path="referrals" element={<Referrals />} />
        <Route path="trip-reviews" element={<TripReviews />} />
        <Route path="fleet" element={<Fleet />} />
        <Route path="fleet/businesses" element={<Businesses />} />
        <Route path="fleet/:id" element={<FleetDetail />} />
        <Route path="vehicles" element={<Vehicles />} />
        <Route path="vehicles/:id" element={<VehicleDetail />} />
        <Route path="finances/wallet" element={<Wallet />} />
        <Route path="finances/vehicle-plans" element={<VehiclePlans />} />
        <Route path="finances/vehicle-plans/:id" element={<VehiclePlanDetail />} />
        <Route path="finances/vehicle-savings" element={<VehicleSavings />} />
        <Route path="finances/vehicle-savings/:id" element={<VehicleSavingsDetail />} />
        <Route path="finances/payout" element={<Payout />} />
        <Route path="finances/payouts" element={<Navigate to="/finances/payout?tab=drivers" replace />} />
        <Route path="finances/debts" element={<Debts />} />
        <Route path="finances/adjustments" element={<Adjustments />} />
        <Route path="finances/reconciliation" element={<Reconciliation />} />
        <Route path="finances/revenue" element={<Revenue />} />
        <Route path="finances/ledger" element={<LedgerPage />} />
        <Route path="setup/asset-types" element={<AssetTypes />} />
        <Route path="setup/revenue" element={<RevenueSetup />} />
        <Route path="setup/cancellation" element={<CancellationPolicy />} />
        <Route path="setup/reminders" element={<DriverReminders />} />
        <Route path="setup/operating-area" element={<OperatingArea />} />
        <Route path="setup/vehicle-savings" element={<VehicleSavingsSetup />} />
        <Route path="setup/driver-search" element={<DriverSearchSetup />} />
        <Route path="finances/stakeholders" element={<Navigate to="/finances/payout" replace />} />
        <Route path="promo" element={<Promos />} />
        <Route path="support" element={<SupportQueue />} />
        <Route path="support/:id" element={<TicketDetail />} />
        <Route path="recordings" element={<Recordings />} />
        <Route path="activity" element={<Activity />} />
        <Route path="team" element={<Members />} />
        <Route path="team/:id" element={<MemberDetail />} />
        <Route path="team/roles" element={<Roles />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
