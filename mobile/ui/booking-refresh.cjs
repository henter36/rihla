// Called inside the account runner so a second tap cannot race the refresh.
// A conflict invalidates the open review. Never retry an action on the
// traveler's behalf, even if the following read fails.
async function withBookingRefresh(start, closeReview, reload) {
  try {
    return await start();
  } catch (error) {
    if (error?.status === 409) {
      closeReview();
      await reload();
    }
    throw error;
  }
}

module.exports = {withBookingRefresh};
