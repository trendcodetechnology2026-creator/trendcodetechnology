import { lazy, Suspense, useEffect } from "react";
import { Routes, Route, useLocation } from "react-router-dom";
import Header from "./components/Header.jsx";
import Footer from "./components/Footer.jsx";
import Seo from "./seo/Seo.jsx";

// Load only the route being visited. In particular, signing in should not
// download the public pages, admin tools, and spreadsheet parser together.
const Home = lazy(() => import("./pages/Home.jsx"));
const About = lazy(() => import("./pages/About.jsx"));
const Services = lazy(() => import("./pages/Services.jsx"));
const ServiceDetail = lazy(() => import("./pages/ServiceDetail.jsx"));
const HrServices = lazy(() => import("./pages/HrServices.jsx"));
const HrDetail = lazy(() => import("./pages/HrDetail.jsx"));
const Bpo = lazy(() => import("./pages/Bpo.jsx"));
const BpoDetail = lazy(() => import("./pages/BpoDetail.jsx"));
const Careers = lazy(() => import("./pages/Careers.jsx"));
const CareerCategory = lazy(() => import("./pages/CareerCategory.jsx"));
const Contact = lazy(() => import("./pages/Contact.jsx"));
const Internship = lazy(() => import("./pages/Internship.jsx"));
const Tourism = lazy(() => import("./pages/Tourism.jsx"));
const Gallery = lazy(() => import("./pages/Gallery.jsx"));
const SisterSite = lazy(() => import("./pages/SisterSite.jsx"));
const Login = lazy(() => import("./pages/Login.jsx"));
const AttendancePortal = lazy(() => import("./pages/AttendancePortal.jsx"));
const OfferAccept = lazy(() => import("./pages/OfferAccept.jsx"));
const Admin = lazy(() => import("./pages/Admin.jsx"));
const NotFound = lazy(() => import("./pages/NotFound.jsx"));
const WhatsAppFloat = lazy(() => import("./components/WhatsAppFloat.jsx"));
const AdDisplay = lazy(() => import("./components/AdDisplay.jsx"));
const TctMascot = lazy(() => import("./mascot/TctMascot.jsx"));

function RouteLoading() {
  return (
    <div
      className="container"
      role="status"
      aria-live="polite"
      style={{ minHeight: "45vh", paddingBlock: 48 }}
    >
      Loading page…
    </div>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();

  useEffect(() => {
    // Route changes must jump to the top instantly — "smooth" scrolling here
    // animates from the bottom of the previous page and feels broken.
    const html = document.documentElement;
    html.classList.add("no-smooth-scroll");
    window.scrollTo(0, 0);
    const raf = requestAnimationFrame(() =>
      html.classList.remove("no-smooth-scroll")
    );
    return () => cancelAnimationFrame(raf);
  }, [pathname]);

  return null;
}

export default function App() {
  const { pathname } = useLocation();
  const isPortal = /^\/(admin|login|attendance|attendance-login)(\/|$)/.test(pathname);

  return (
    <>
      <ScrollToTop />
      <Seo />
      <Header />
      <main>
        <Suspense fallback={<RouteLoading />}>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/about" element={<About />} />
            <Route path="/services" element={<Services />} />
            <Route path="/services/:slug" element={<ServiceDetail />} />
            <Route path="/hr-services" element={<HrServices />} />
            <Route path="/hr-services/:slug" element={<HrDetail />} />
            <Route path="/bpo" element={<Bpo />} />
            <Route path="/bpo/:slug" element={<BpoDetail />} />
            <Route path="/careers" element={<Careers />} />
            <Route path="/internship" element={<Internship />} />
            <Route path="/tourism" element={<Tourism />} />
            {/* Sister sites — real domains get wired up in src/data/sites.js */}
            <Route
              path="/tct-fashionhub"
              element={<SisterSite siteKey="fashionhub" />}
            />
            <Route path="/tct-trader" element={<SisterSite siteKey="trader" />} />
            <Route
              path="/tct-overseas-edu"
              element={<SisterSite siteKey="overseas" />}
            />
            <Route path="/gallery" element={<Gallery />} />
            <Route path="/careers/:track" element={<CareerCategory />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/login" element={<Login />} />
            <Route path="/attendance-login" element={<AttendancePortal />} />
            <Route path="/attendance" element={<AttendancePortal />} />
            <Route path="/offer-accept/:token" element={<OfferAccept />} />
            <Route path="/admin" element={<Admin />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </main>
      <Footer />
      {!isPortal && (
        <Suspense fallback={null}>
          <WhatsAppFloat />
          <AdDisplay />
          <TctMascot />
        </Suspense>
      )}
    </>
  );
}
