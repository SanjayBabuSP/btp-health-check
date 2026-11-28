import { diffMetadataXml, diffModels, hasFindingsAtOrAbove, summarize } from '../../src/odata/diff';
import { expandType, parseMetadataXml } from '../../src/odata/metadata';
import { hasChanges, renderDiffReport } from '../../src/odata/render';

const BASELINE = `<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:DataServices>
    <Schema Namespace="Demo" Alias="D" xmlns="http://docs.oasis-open.org/odata/ns/edm">
      <EntityType Name="Book">
        <Key><PropertyRef Name="ID"/></Key>
        <Property Name="ID" Type="Edm.String" Nullable="false"/>
        <Property Name="Title" Type="Edm.String" MaxLength="100"/>
        <Property Name="Price" Type="Edm.Decimal" Precision="10" Scale="2" Nullable="false" DefaultValue="0"/>
        <Property Name="Status" Type="Edm.String"/>
        <NavigationProperty Name="Author" Type="D.Author" ContainsTarget="false"/>
        <NavigationProperty Name="Pages" Type="Collection(D.Page)" ContainsTarget="true"/>
      </EntityType>
      <EntityType Name="Author">
        <Key><PropertyRef Name="ID"/></Key>
        <Property Name="ID" Type="Edm.Guid" Nullable="false"/>
      </EntityType>
      <EntityType Name="Page">
        <Key><PropertyRef Name="ID"/></Key>
        <Property Name="ID" Type="Edm.Int32" Nullable="false"/>
      </EntityType>
      <EntityContainer Name="Container">
        <EntitySet Name="Books" EntityType="D.Book"/>
        <EntitySet Name="Authors" EntityType="D.Author"/>
        <ActionImport Name="Reset" Action="D.Reset"/>
      </EntityContainer>
      <Action Name="Reset">
        <Parameter Name="hard" Type="Edm.Boolean" Nullable="false"/>
      </Action>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>`;

const CURRENT = `<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">
  <edmx:DataServices>
    <Schema Namespace="Demo" Alias="D" xmlns="http://docs.oasis-open.org/odata/ns/edm">
      <EntityType Name="Book">
        <Key><PropertyRef Name="ID"/></Key>
        <Property Name="ID" Type="Edm.String" Nullable="false"/>
        <Property Name="Title" Type="Edm.String" MaxLength="50"/>
        <Property Name="Status" Type="Edm.String" Nullable="false"/>
        <Property Name="Subtitle" Type="Edm.String"/>
        <Property Name="IsActive" Type="Edm.Boolean" Nullable="false"/>
        <NavigationProperty Name="Pages" Type="Collection(D.Page)" Multiplicity="0..1" ContainsTarget="false"/>
      </EntityType>
      <EntityType Name="Author">
        <Key><PropertyRef Name="ID"/></Key>
        <Property Name="ID" Type="Edm.Guid" Nullable="false"/>
        <Property Name="AuthorCode" Type="Edm.String" Nullable="false"/>
      </EntityType>
      <EntityType Name="Genre">
        <Key><PropertyRef Name="ID"/></Key>
        <Property Name="ID" Type="Edm.String" Nullable="false"/>
      </EntityType>
      <EntityContainer Name="Container">
        <EntitySet Name="Books" EntityType="D.Book" creatable="false"/>
        <EntitySet Name="Authors" EntityType="D.Author"/>
        <EntitySet Name="Genres" EntityType="D.Genre"/>
        <ActionImport Name="Reset" Action="D.Reset"/>
      </EntityContainer>
      <Action Name="Reset">
        <Parameter Name="soft" Type="Edm.Boolean" Nullable="false"/>
      </Action>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>`;

const V2 = `<?xml version="1.0" encoding="utf-8"?>
<edmx:Edmx Version="1.0" xmlns:edmx="http://schemas.microsoft.com/ado/2007/06/edmx" xmlns:m="http://schemas.microsoft.com/ado/2007/08/dataservices/metadata">
  <edmx:DataServices>
    <Schema Namespace="Legacy" xmlns="http://schemas.microsoft.com/ado/2008/09/edm">
      <EntityType Name="Order">
        <Key><PropertyRef Name="ID"/></Key>
        <Property Name="ID" Type="Edm.String" Nullable="false"/>
        <Property Name="Amount" Type="Edm.Decimal" Precision="12" Scale="2"/>
      </EntityType>
      <EntityContainer Name="Container" m:IsDefaultEntityContainer="true">
        <EntitySet Name="Orders" EntityType="Legacy.Order" sap:creatable="false" sap:updatable="false" xmlns:sap="http://www.sap.com/Protocols/SAPData"/>
      </EntityContainer>
    </Schema>
  </edmx:DataServices>
</edmx:Edmx>`;

describe('OData metadata parser', () => {
  it('parses V4 entities, aliases, keys, facets and navigation properties', () => {
    const model = parseMetadataXml(BASELINE);
    const book = model.entityTypes.get('Demo.Book');

    expect(model.version).toBe('4');
    expect(book?.key).toEqual(['ID']);
    expect(book?.properties.get('Title')).toMatchObject({
      type: 'Edm.String',
      maxLength: 100,
      nullable: true,
    });
    expect(book?.properties.get('Price')).toMatchObject({
      precision: 10,
      scale: 2,
      nullable: false,
      defaultValue: '0',
    });
    expect(book?.navigationProperties.get('Author')).toMatchObject({ type: 'Demo.Author' });
    expect(book?.navigationProperties.get('Pages')).toMatchObject({
      containsTarget: true,
      type: 'Collection(Demo.Page)',
    });
    expect(model.entitySets.get('Container.Books')?.entityType).toBe('Demo.Book');
    expect(model.operations.get('Demo.Reset')?.parameters.get('hard')).toMatchObject({
      nullable: false,
    });
  });

  it('parses V2 metadata and SAP entity-set flags', () => {
    const model = parseMetadataXml(V2);

    expect(model.version).toBe('2');
    expect(model.entitySets.get('Container.Orders')).toMatchObject({
      creatable: false,
      updatable: false,
    });
  });

  it('expands aliases and collection wrappers', () => {
    const aliases = new Map([['D', 'Demo']]);

    expect(expandType('D.Book', 'Demo', aliases)).toBe('Demo.Book');
    expect(expandType('Collection(D.Book)', 'Demo', aliases)).toBe('Collection(Demo.Book)');
    expect(expandType('Edm.String', 'Demo', aliases)).toBe('Edm.String');
    expect(expandType(undefined, 'Demo', aliases)).toBeUndefined();
  });

  it('rejects XML without an EDMX root', () => {
    expect(() => parseMetadataXml('<root/>')).toThrow(/Edmx/);
    expect(() => parseMetadataXml('<Edmx><DataServices><Schema/></DataServices></Edmx>')).toThrow(
      /EntityType|EntityContainer|Schema|root/
    );
  });
});

describe('OData contract diff', () => {
  it('classifies breaking, risky and compatible changes', () => {
    const report = diffMetadataXml(BASELINE, CURRENT, {
      baselineLabel: 'old.xml',
      currentLabel: 'new.xml',
    });
    const codes = report.findings.map((finding) => finding.code);

    expect(report.baseline).toBe('old.xml');
    expect(report.current).toBe('new.xml');
    expect(codes).toEqual(
      expect.arrayContaining([
        'property-removed',
        'max-length-narrowed',
        'required-property-added',
        'property-added',
        'nullable-narrowed',
        'navigation-property-removed',
        'navigation-multiplicity-changed',
        'contains-target-removed',
        'entity-type-removed',
        'entity-type-added',
        'entity-set-added',
        'entity-set-creatable-changed',
        'operation-parameter-removed',
        'required-operation-parameter-added',
      ])
    );
    expect(report.summary.breaking).toBeGreaterThan(0);
    expect(report.summary.compatible).toBeGreaterThan(0);
  });

  it('returns no findings for identical metadata', () => {
    const report = diffMetadataXml(BASELINE, BASELINE);

    expect(report.findings).toEqual([]);
    expect(hasChanges(report)).toBe(false);
    expect(hasFindingsAtOrAbove(report, 'any')).toBe(false);
  });

  it('detects removed and added entities and operations', () => {
    const baseline = parseMetadataXml(BASELINE);
    const current = parseMetadataXml(CURRENT);
    const report = diffModels(baseline, current);

    expect(report.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'entity-type-removed', severity: 'breaking' }),
        expect.objectContaining({ code: 'operation-parameter-removed' }),
      ])
    );
    expect(summarize(report.findings).total).toBe(report.findings.length);
  });

  it('applies failure thresholds', () => {
    const report = diffMetadataXml(BASELINE, CURRENT);

    expect(hasFindingsAtOrAbove(report, 'never')).toBe(false);
    expect(hasFindingsAtOrAbove(report, 'breaking')).toBe(true);
    expect(hasFindingsAtOrAbove(report, 'risky')).toBe(true);
    expect(hasFindingsAtOrAbove(report, 'any')).toBe(true);
  });

  it('can include annotation changes', () => {
    const baseline = BASELINE.replace(
      '<EntityType Name="Book">',
      '<EntityType Name="Book"><Annotation Term="UI.HeaderInfo" String="Old"/>'
    );
    const report = diffMetadataXml(baseline, BASELINE, { includeAnnotations: true });

    expect(report.findings).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'annotation-removed' })])
    );
  });

  it('renders text, JSON, Markdown and SARIF', () => {
    const report = diffMetadataXml(BASELINE, CURRENT);
    const text = renderDiffReport(report, 'text');
    const json = JSON.parse(renderDiffReport(report, 'json')) as { tool: string };
    const markdown = renderDiffReport(report, 'markdown');
    const sarif = JSON.parse(renderDiffReport(report, 'sarif')) as {
      version: string;
      runs: Array<{ results: unknown[] }>;
    };

    expect(text).toContain('BREAKING');
    expect(json.tool).toBe('odata-contract-diff');
    expect(markdown).toContain('| Severity | Target | Change |');
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0]?.results.length).toBeGreaterThan(0);
    expect(renderDiffReport(diffMetadataXml(BASELINE, BASELINE), 'text')).toContain(
      'No contract changes'
    );
  });
});
