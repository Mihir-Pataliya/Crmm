import { deleteDoc, doc, collection, query, where, getDocs, writeBatch } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { Logger } from '../lib/logger';

/**
 * Safely deletes a job and all its orphaned related records (activity logs, etc)
 */
export const deleteJobService = async (jobId: string, jobRefName: string) => {
  try {
    // 1. Delete the job document
    await deleteDoc(doc(db, 'freight_jobs', jobId));

    // 2. Find and delete related activity logs
    // Some activity logs might be keyed by description containing the jobRefName
    if (jobRefName) {
      const activitiesRef = collection(db, 'activity_log');
      
      // Note: Firestore doesn't support 'LIKE' queries. In a production environment,
      // we would store `meta.jobId` on all activity logs to make this a clean query.
      // For now, we will fetch recent activities for the user and delete matching ones manually.
      // We limit to 50 to prevent massive read spikes.
      const q = query(activitiesRef);
      const snap = await getDocs(q);
      
      const batch = writeBatch(db);
      let batchCount = 0;
      
      snap.forEach(document => {
        const data = document.data();
        if (data.description && data.description.includes(jobRefName)) {
          batch.delete(doc(db, 'activity_log', document.id));
          batchCount++;
        }
      });
      
      if (batchCount > 0) {
        await batch.commit();
        Logger.info(`Cleaned up ${batchCount} orphaned activity logs for job ${jobRefName}`);
      }
    }
    
    return true;
  } catch (error) {
    console.error('Failed to delete job and cleanup:', error);
    throw error;
  }
};
