import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import ClubList from './ClubList';
import { HomeHero, NoClubsData } from './SiteChrome';

// Rebuild the page at most once an hour (data changes weekly).
export const revalidate = 3600;

async function getClubs() {
  const snap = await getDoc(doc(db, 'meta', 'index'));
  if (!snap.exists()) return [];
  const clubs = snap.data().clubs || {};
  return Object.values(clubs).sort((a, b) => a.code.localeCompare(b.code, 'pt'));
}

export default async function Home() {
  const clubs = await getClubs();

  return (
    <>
      <HomeHero />

      {clubs.length === 0 ? (
        <NoClubsData />
      ) : (
        <ClubList clubs={clubs} />
      )}
    </>
  );
}
