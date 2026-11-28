import { createCfClient } from '../../src/cf/client';
import { loadAppBindings, loadAppDestinations } from '../../src/cf/destination';
import { createCfRunner, TARGET } from '../helpers/cf-api';

const APP_GUID = 'app-guid';

function responses(): Map<string, unknown> {
  return new Map<string, unknown>([
    [
      `curl /v3/apps?names=demo&per_page=2&space_guids=space-guid`,
      {
        resources: [
          {
            guid: APP_GUID,
            name: 'demo',
            state: 'STARTED',
            relationships: { space: { data: { guid: 'space-guid' } } },
          },
        ],
      },
    ],
    [
      `curl /v3/service_credential_bindings?app_guids=${APP_GUID}&per_page=5000`,
      {
        resources: [
          {
            guid: 'b-dest',
            name: 'dest-binding',
            type: 'app',
            relationships: { service_instance: { data: { guid: 'si-dest' } } },
          },
          {
            guid: 'b-conn',
            name: 'conn-binding',
            type: 'app',
            relationships: { service_instance: { data: { guid: 'si-conn' } } },
          },
          {
            guid: 'b-xsuaa',
            name: 'xsuaa-binding',
            type: 'app',
            relationships: { service_instance: { data: { guid: 'si-xsuaa' } } },
          },
        ],
      },
    ],
    [
      'curl /v3/service_instances?guids=si-dest,si-conn,si-xsuaa&per_page=5000',
      {
        resources: [
          { guid: 'si-dest', name: 'my-destination', tags: ['destination'] },
          { guid: 'si-conn', name: 'my-connectivity', tags: ['connectivity'] },
          { guid: 'si-xsuaa', name: 'my-xsuaa', tags: ['xsuaa'] },
        ],
      },
    ],
    [
      'curl /v3/service_credential_bindings/b-dest/details',
      {
        credentials: {
          url: 'https://destination.example.test',
          clientid: 'client-id',
          clientsecret: 'client-secret',
        },
      },
    ],
    [
      'curl /v3/service_credential_bindings/b-conn/details',
      { credentials: { onpremise_proxy_host: 'proxy', onpremise_proxy_port: '20003' } },
    ],
    [
      'curl /v3/service_credential_bindings/b-xsuaa/details',
      { credentials: { clientid: 'xsuaa-id', clientsecret: 'xsuaa-secret' } },
    ],
  ]);
}

describe('destination --app credentials', () => {
  it('loads destination, connectivity and XSUAA credentials in memory', async () => {
    const client = createCfClient({ runner: createCfRunner(responses()) });
    const bindings = await loadAppBindings(client, TARGET, 'demo');

    expect(Object.keys(bindings.services)).toEqual(
      expect.arrayContaining(['my-destination', 'my-connectivity', 'my-xsuaa'])
    );
    expect(bindings.services['my-destination']?.[0]?.credentials).toMatchObject({
      url: 'https://destination.example.test',
    });
    expect(bindings.sources).toEqual(['cf-app:demo']);
  });

  it('lists destinations and proxy types best effort', async () => {
    const client = createCfClient({ runner: createCfRunner(responses()) });
    const fetchImpl = (async (url: string | URL) => {
      if (String(url).endsWith('/oauth/token')) {
        return {
          ok: true,
          json: async () => ({ access_token: 'token' }),
        };
      }

      return {
        ok: true,
        json: async () => [
          { Name: 'S4', ProxyType: 'OnPremise', Authentication: 'PrincipalPropagation' },
          { Name: 'WEB', ProxyType: 'Internet' },
        ],
      };
    }) as unknown as typeof fetch;
    const destinations = await loadAppDestinations(client, TARGET, 'demo', { fetchImpl });

    expect(destinations).toEqual([
      { name: 'S4', proxyType: 'OnPremise', authentication: 'PrincipalPropagation' },
      { name: 'WEB', proxyType: 'Internet', authentication: undefined },
    ]);
  });

  it('returns undefined when no destination binding exists', async () => {
    const client = createCfClient({
      runner: createCfRunner(
        new Map<string, unknown>([
          [
            `curl /v3/apps?names=demo&per_page=2&space_guids=space-guid`,
            {
              resources: [
                {
                  guid: APP_GUID,
                  name: 'demo',
                  relationships: { space: { data: { guid: 'space-guid' } } },
                },
              ],
            },
          ],
          [
            `curl /v3/service_credential_bindings?app_guids=${APP_GUID}&per_page=5000`,
            { resources: [] },
          ],
        ])
      ),
    });

    await expect(loadAppDestinations(client, TARGET, 'demo')).resolves.toBeUndefined();
  });
});
