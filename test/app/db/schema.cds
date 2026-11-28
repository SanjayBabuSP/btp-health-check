namespace test.plugin;

@title: '{i18n>Items_title}'
entity Items {
  key ID          : UUID;
      @title: '{i18n>Items_name}'
      name        : String;
      description : String;
      status      : String;
}
