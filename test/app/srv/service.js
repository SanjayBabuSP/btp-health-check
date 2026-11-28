module.exports = class TestService extends require('@sap/cds').ApplicationService {
  init() {
    this.on('whoami', (req) => req.user?.id ?? 'anonymous');
    return super.init();
  }
};
