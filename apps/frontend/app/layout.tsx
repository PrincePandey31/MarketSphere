import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = {title:'MarketSphere | Shop smarter',description:'Multi-vendor marketplace'};
export default function Layout({children}:{children:React.ReactNode}) {return <html lang="en"><body>{children}</body></html>}
